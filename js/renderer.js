/**
 * WebGL2 instanced renderer with shared mipmapped glyph atlas, continuous
 * left-to-tree-to-right letter ribbon, GPU travelling illumination waves,
 * 3D-istic pine boughs, glossy banded baubles, lidded 3D gifts with contact
 * shadows, slow-igniting fiery embers, and 1/4 + 1/8-res Gaussian bloom.
 */
import {
  TAU, clamp, smoothstep, easeOutCubic, hexToRgb,
  makeCamera, updateCamera, projectPoint, rotateVector, sortDepthIndices,
} from './math.js';
import { GlyphAtlas } from './atlas.js';
import { updateDecorations } from './tree.js';

const QUALITY = [
  { dprCap: 1.0, bloom: 0 },
  { dprCap: 1.25, bloom: 1 },
  { dprCap: 1.5, bloom: 2 },
];

const LIGHT_LEN = Math.hypot(-0.5, 0.45, 0.74);
const LIGHT_DIR = [-0.5 / LIGHT_LEN, 0.45 / LIGHT_LEN, 0.74 / LIGHT_LEN];

const MAX_BULBS = 256;
const GLYPH_TEXELS = 9;
const GLYPHS_PER_ROW = 32;

const GIFT_FACES = [
  { idx: [4, 5, 7, 6], n: [0, 1, 0], top: true },
  { idx: [1, 3, 7, 5], n: [1, 0, 0], top: false },
  { idx: [2, 0, 4, 6], n: [-1, 0, 0], top: false },
  { idx: [3, 2, 6, 7], n: [0, 0, 1], top: false },
  { idx: [0, 1, 5, 4], n: [0, 0, -1], top: false },
];

/* ----------------------------- GL helpers ----------------------------- */

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${info}`);
  }
  return prog;
}

function createRenderTarget(gl, width, height, withDepth = false) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

  let depthRb = null;
  if (withDepth) {
    depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
  }

  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ok) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    if (depthRb) gl.deleteRenderbuffer(depthRb);
    return null;
  }
  return { fbo, tex, depthRb, width, height };
}

/* ------------------------------ shaders ------------------------------- */

const QUAD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const STAR_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPosDepthRad;
layout(location = 2) in vec4 aAnim;
layout(location = 3) in vec4 aExtra;

uniform vec2 uViewport;
uniform float uTime;
uniform float uTwinkleSpeed;
uniform vec2 uParallax;

out vec2 vLocal;
out vec3 vColor;
out float vAlpha;
out float vGlint;

void main() {
  float fadeIn = smoothstep(aExtra.x, aExtra.x + 1.4, uTime);
  if (fadeIn <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  float a = uTime * aAnim.y * uTwinkleSpeed;
  float tw = 0.5 + 0.5 * (0.72 * sin(a + aAnim.z) + 0.28 * sin(a * 2.31 + aAnim.w));
  float alpha = aAnim.x * fadeIn * (0.45 + 0.55 * tw);

  vec2 center = aPosDepthRad.xy * uViewport + uParallax * vec2(10.0, 7.0) * aPosDepthRad.z;
  float glint = smoothstep(0.35, 0.72, aAnim.x);
  float quadScale = mix(2.4, 5.4, glint);
  float r = aPosDepthRad.w * quadScale;
  vec2 px = center + aCorner * r;
  vec2 ndc = (px / uViewport) * 2.0 - 1.0;
  ndc.y = -ndc.y;

  gl_Position = vec4(ndc, 0.0, 1.0);
  vLocal = aCorner * quadScale;
  vColor = aExtra.yzw;
  vAlpha = alpha;
  vGlint = glint * (0.5 + 0.5 * tw);
}
`;

const STAR_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec3 vColor;
in float vAlpha;
in float vGlint;
out vec4 fragColor;
void main() {
  float d = length(vLocal);
  float core = 1.0 - smoothstep(0.32, 1.0, d);
  float halo = exp(-d * d * 1.8) * 0.36;
  float crossSpike = (exp(-abs(vLocal.x) * 4.4) * exp(-abs(vLocal.y) * 0.65)
                    + exp(-abs(vLocal.y) * 4.4) * exp(-abs(vLocal.x) * 0.65)) * 0.32 * vGlint;
  float a = (core + halo + crossSpike) * vAlpha;
  if (a < 0.004) discard;
  vec3 rgb = mix(vColor, vec3(0.96, 1.0, 0.98), core * 0.5);
  fragColor = vec4(rgb * a, a);
}
`;

const ATMOS_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uCenter;
uniform vec2 uRadii;
uniform vec3 uColor;
uniform float uAlpha;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 d = (vUv - uCenter) / max(uRadii, vec2(0.001));
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  float falloff = exp(-r * r * 3.6) * (1.0 - smoothstep(0.65, 1.0, r));
  float dither = (hash12(gl_FragCoord.xy) - 0.5) * 0.014;
  float a = max(0.0, falloff * uAlpha + dither * falloff);
  fragColor = vec4(uColor * a, a);
}
`;

const GIFT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec4 aColor;
uniform vec2 uViewport;
out vec4 vColor;
void main() {
  vec2 ndc = (aPos / uViewport) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  vColor = aColor;
}
`;

const GIFT_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 fragColor;
void main() {
  fragColor = vec4(vColor.rgb * vColor.a, vColor.a);
}
`;

const WOOD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aRoot;
layout(location = 3) in vec2 aMeta; // tAppear, tone

uniform float uTime;
uniform float uMotion;
uniform float uCosY;
uniform float uSinY;
uniform float uCosX;
uniform float uSinX;
uniform float uFocal;
uniform float uCamScale;
uniform float uYMid;
uniform vec2 uViewport;

out vec3 vNormal;
out float vTone;
out float vAlpha;

void main() {
  float age = uTime - aMeta.x;
  if (age <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  float grow = smoothstep(0.0, 0.52, age);
  vec3 pos = mix(aRoot, aPos, grow);
  float breathe = uMotion * 0.005 * sin(uTime * 0.8);
  pos.x *= 1.0 + breathe;
  pos.z *= 1.0 + breathe;

  float x1 = pos.x * uCosY + pos.z * uSinY;
  float z1 = -pos.x * uSinY + pos.z * uCosY;
  float y2 = pos.y * uCosX - z1 * uSinX;
  float z2 = pos.y * uSinX + z1 * uCosX;
  float s = uFocal / max(40.0, uFocal - z2);

  vec2 screenPx = vec2(x1, y2 - uYMid) * s * uCamScale;
  float ndcZ = clamp(-z2 / 1200.0, -0.98, 0.98);
  gl_Position = vec4(screenPx / (uViewport * 0.5), ndcZ, 1.0);

  float nx1 = aNormal.x * uCosY + aNormal.z * uSinY;
  float nz1 = -aNormal.x * uSinY + aNormal.z * uCosY;
  float ny2 = aNormal.y * uCosX - nz1 * uSinX;
  float nz2 = aNormal.y * uSinX + nz1 * uCosX;
  vNormal = normalize(vec3(nx1, ny2, nz2));
  vTone = aMeta.y;
  vAlpha = smoothstep(0.0, 0.16, age);
}
`;

const WOOD_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in float vTone;
in float vAlpha;

uniform vec3 uLightDir;
uniform vec3 uBark0;
uniform vec3 uBark1;
uniform vec3 uBark2;
uniform vec3 uEmerald;

out vec4 fragColor;

void main() {
  if (vAlpha < 0.01) discard;
  vec3 N = normalize(vNormal);
  float lambert = max(0.0, dot(N, uLightDir));
  float t = clamp((0.18 + 0.56 * lambert) * vTone, 0.0, 1.0);
  vec3 bark = t < 0.55 ? mix(uBark0, uBark1, t / 0.55) : mix(uBark1, uBark2, (t - 0.55) / 0.45);
  float bounce = max(0.0, N.y * 0.5 + 0.5) * 0.045;
  vec3 col = bark + uEmerald * bounce;
  fragColor = vec4(col * vAlpha, vAlpha);
}
`;

const GLYPH_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in float aGlyphId;

uniform highp sampler2D uGlyphData;

uniform float uTime;
uniform float uMotion;
uniform float uCosY;
uniform float uSinY;
uniform float uCosX;
uniform float uSinX;
uniform float uFocal;
uniform float uCamScale;
uniform float uYMid;
uniform float uFaceRange;
uniform vec2 uViewport;
uniform float uFontWorld;
uniform float uQuadScale;
uniform float uTreeHeight;
uniform float uBaseRadius;
uniform float uFoliageStart;
uniform float uFoliageEnd;
uniform vec2 uPointer;
uniform float uHoverStrength;

uniform float uAmbient;
uniform float uGlowIntensity;
uniform float uApexLevel;
uniform float uSparkEnv;
uniform float uWaveEnv;
uniform vec3 uLightDir;
uniform float uBulbLevels[${MAX_BULBS}];

uniform vec3 uPal0;
uniform vec3 uPal1;
uniform vec3 uPal2;
uniform vec3 uPal3;
uniform vec3 uPal4;
uniform vec3 uBark0;
uniform vec3 uBark1;
uniform vec3 uBark2;

out vec2 vUv;
out vec3 vColor;
out float vAlpha;
out float vIsColor;

vec4 fetchTexel(int idx, int offset) {
  int col = (idx & 31) * ${GLYPH_TEXELS} + offset;
  int row = idx >> 5;
  return texelFetch(uGlyphData, ivec2(col, row), 0);
}

vec3 sampleFoliage(float t) {
  if (t < 0.28) return mix(uPal0, uPal1, t / 0.28);
  if (t < 0.70) return mix(uPal1, uPal2, (t - 0.28) / 0.42);
  if (t < 0.90) return mix(uPal2, uPal3, (t - 0.70) / 0.20);
  return mix(uPal3, uPal4, (t - 0.90) / 0.10);
}

vec3 sampleBark(float t) {
  if (t < 0.55) return mix(uBark0, uBark1, t / 0.55);
  return mix(uBark1, uBark2, (t - 0.55) / 0.45);
}

void main() {
  int idx = int(aGlyphId + 0.5);
  vec4 d0 = fetchTexel(idx, 0);
  float age = uTime - d0.w;
  if (age <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  vec4 d1 = fetchTexel(idx, 1);
  vec4 d2 = fetchTexel(idx, 2);
  vec4 d3 = fetchTexel(idx, 3);
  vec4 d4 = fetchTexel(idx, 4); // final UV
  vec4 d5 = fetchTexel(idx, 5);
  vec4 d6 = fetchTexel(idx, 6);
  vec4 d7 = fetchTexel(idx, 7);
  vec4 d8 = fetchTexel(idx, 8); // scrambled alt UV

  float flight = max(0.01, d1.w);
  float p = min(1.0, age / flight);
  float invP = 1.0 - p;
  float ease = 1.0 - invP * invP * invP;
  float rem = 1.0 - ease;
  float fade = smoothstep(0.0, 0.22, p);

  // Unfurl directly from the passing spiral ribbon onto the 3D bough slot
  float uNorm = clamp((d2.w - uFoliageStart) / max(0.1, uFoliageEnd - uFoliageStart), 0.0, 1.0);
  float thRib = 3.14159265 + uNorm * 3.5 * 6.2831853;
  float rRib = uBaseRadius * (1.02 - uNorm * 0.92);
  float ribX = rRib * cos(thRib);
  float ribZ = rRib * sin(thRib);

  float swirl = rem * 0.65 * uMotion;
  float csS = cos(swirl);
  float snS = sin(swirl);

  float ph = d5.x * 6.2831853;
  float tint = d6.z;
  float breathe = uMotion * 0.006 * sin(uTime * 0.8);
  float sway = (tint > 0.5) ? 0.0 : uMotion * sin(uTime * 0.7 + ph);
  float radialLive = 1.0 + breathe + sway * 0.011;

  float targetX = d0.x * radialLive;
  float targetZ = d0.z * radialLive;
  float px0 = mix(targetX, ribX, rem);
  float pz0 = mix(targetZ, ribZ, rem);
  float wx = px0 * csS - pz0 * snS;
  float wz = px0 * snS + pz0 * csS;
  float wy = d0.y - rem * 18.0 * uMotion + ((tint > 0.5) ? 0.0 : uMotion * 0.85 * sin(uTime * 0.55 + ph * 1.7));

  vec3 tWorld = vec3(d1.x * csS - d1.z * snS, d1.y, d1.x * snS + d1.z * csS);
  vec3 uWorld = vec3(d2.x * csS - d2.z * snS, d2.y, d2.x * snS + d2.z * csS);
  vec3 nWorld = vec3(d3.x * csS - d3.z * snS, d3.y, d3.x * snS + d3.z * csS);

  float x1 = wx * uCosY + wz * uSinY;
  float z1 = -wx * uSinY + wz * uCosY;
  float y2 = wy * uCosX - z1 * uSinX;
  float z2 = wy * uSinX + z1 * uCosX;
  float s = uFocal / max(40.0, uFocal - z2);

  float face = clamp(0.5 + (0.5 * z1) / uFaceRange, 0.0, 1.0);

  float tx1 = tWorld.x * uCosY + tWorld.z * uSinY;
  float tz1 = -tWorld.x * uSinY + tWorld.z * uCosY;
  float ty2 = tWorld.y * uCosX - tz1 * uSinX;

  float ux1 = uWorld.x * uCosY + uWorld.z * uSinY;
  float uz1 = -uWorld.x * uSinY + uWorld.z * uCosY;
  float uy2 = uWorld.y * uCosX - uz1 * uSinX;

  float adv = length(vec2(tx1, ty2));
  if (adv > 0.001 && adv < 0.72) {
    float boost = mix(adv, 0.72, 0.65) / adv;
    tx1 *= boost;
    ty2 *= boost;
  }
  float det = tx1 * uy2 - ty2 * ux1;
  if (det < 0.0) {
    tx1 = -tx1;
    ty2 = -ty2;
  }
  float edge = 0.35 + 0.65 * smoothstep(0.03, 0.30, abs(det));

  float nx1 = nWorld.x * uCosY + nWorld.z * uSinY;
  float nz1 = -nWorld.x * uSinY + nWorld.z * uCosY;
  float ny2 = nWorld.y * uCosX - nz1 * uSinX;
  float nz2 = nWorld.y * uSinX + nz1 * uCosX;
  float lambert = max(0.0, dot(vec3(nx1, ny2, nz2), uLightDir));
  float rim = pow(1.0 - max(0.0, nz2), 2.4) * (0.14 * face);

  float depthLight = 0.56 * pow(face, 1.35) + 0.44 * lambert;
  float base = uAmbient + 0.34 * depthLight + rim;
  if (tint < 0.5) base *= 0.64 + 0.36 * smoothstep(0.08, 0.70, d3.w);
  base *= d5.w;

  // Dynamic, continuous travelling lighting animations throughout the tree
  float wave = 0.0;
  float breathPulse = 0.0;
  if (tint < 0.5 && uWaveEnv > 0.0) {
    float u = d2.w;
    float angle = d6.y;
    float w1 = max(0.0, sin(u * 10.0 - uTime * 1.15 * uMotion + angle * 2.0));
    float w2 = max(0.0, sin(u * 7.0 + uTime * 0.68 * uMotion - angle + 1.9));
    float w3 = 0.5 + 0.5 * sin(u * 4.5 - uTime * 0.9 * uMotion);
    wave = (pow(w1, 4.5) * 0.58 + pow(w2, 4.0) * 0.32) * uWaveEnv * uGlowIntensity * (0.35 + 0.65 * face);
    breathPulse = w3 * 0.14 * uWaveEnv * (0.4 + 0.6 * face);
  }

  float near = 0.0;
  int lIdx = int(d6.w + 0.5);
  if (lIdx >= 0 && lIdx < ${MAX_BULBS}) {
    near = uBulbLevels[lIdx] * d7.x;
  }

  float birth = exp(-age / 0.72);
  float sparkle = 0.0;
  if (d5.z > 0.5 && uSparkEnv > 0.0) {
    sparkle = pow(0.5 + 0.5 * sin(uTime * d5.y * 1.6 + ph), 26.0) * 0.52 * uSparkEnv;
  }

  float apexLift = uApexLevel > 0.0 ? min(uApexLevel, 1.4) * smoothstep(0.76, 0.96, d2.w) * 0.28 : 0.0;
  float spec = 0.08 * pow(lambert, 5.5);

  // Sleek interactive hover wave & luminous mint spotlight under cursor
  vec2 glyphCenterPx = vec2(x1, y2 - uYMid) * s * uCamScale;
  float hoverK = 0.0;
  vec2 hoverPush = vec2(0.0);
  if (uHoverStrength > 0.001 && p > 0.75) {
    vec2 diffH = glyphCenterPx - uPointer;
    float dH = length(diffH);
    float radH = 74.0;
    float falloff = exp(-(dH * dH) / (radH * radH));
    hoverK = falloff * uHoverStrength * smoothstep(0.18, 0.85, face);
    // Outward magnetic ripple + subtle buoyant lift
    float ripple = sin(dH * 0.13 - uTime * 7.5) * 3.8 + 5.5;
    vec2 dirH = dH > 0.5 ? diffH / dH : vec2(0.0, 1.0);
    hoverPush = dirH * (ripple * hoverK) + vec2(0.0, 5.5 * hoverK);
  }

  float colorT = clamp(base + spec + wave + breathPulse + uGlowIntensity * 0.44 * near + sparkle + 0.50 * birth + apexLift + 0.62 * hoverK, 0.0, 1.0);
  // Keep outer word garlands crystal-clear and legible; inner foliage provides rich dark-emerald volume
  float outerBoost = smoothstep(0.45, 0.72, d3.w);
  float depthAlpha = mix(0.12 + 0.36 * pow(face, 1.4), 0.32 + 0.68 * pow(face, 1.05), outerBoost);
  float alpha = min(1.0, depthAlpha * fade + (0.32 * wave + 0.26 * near * uGlowIntensity + 0.30 * sparkle + 0.38 * birth + 0.45 * hoverK) * fade) * edge;

  float sizeBoost = 1.0 + 0.06 * wave + 0.05 * near * uGlowIntensity + 0.12 * birth + 0.30 * hoverK;
  float worldGlyph = uFontWorld * uQuadScale * (0.84 + 0.16 * face) * sizeBoost * d6.x;

  vec2 viewOffset = (vec2(tx1, ty2) * aCorner.x + vec2(ux1, uy2) * aCorner.y) * worldGlyph;
  vec2 screenPx = vec2(x1 + viewOffset.x, y2 + viewOffset.y - uYMid) * s * uCamScale + hoverPush;

  // Scramble briefly right as the glyph leaves the ribbon, then lock cleanly into message
  float scrambleStep = floor(uTime * 12.0 + ph * 10.0);
  bool scrambled = (uMotion > 0.5) && (p < 0.34) && (mod(scrambleStep, 2.0) < 0.5);
  vec4 uvBox = scrambled ? d8 : d4;

  gl_Position = vec4(screenPx / (uViewport * 0.5), 0.0, 1.0);
  vUv = vec2(mix(uvBox.x, uvBox.z, aCorner.x + 0.5), mix(uvBox.w, uvBox.y, aCorner.y + 0.5));
  vColor = (tint > 0.5) ? sampleBark(colorT) : sampleFoliage(colorT);
  vAlpha = alpha;
  vIsColor = d7.y;
}
`;

const GLYPH_FS = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vUv;
in vec3 vColor;
in float vAlpha;
in float vIsColor;
out vec4 fragColor;

void main() {
  vec4 tex = texture(uAtlas, vUv);
  float a = tex.a * vAlpha;
  if (a < 0.008) discard;
  vec3 rgb = mix(vColor, tex.rgb * (0.45 + 0.75 * vColor), vIsColor);
  fragColor = vec4(rgb * a, a);
}
`;

// Continuous flowing letter ribbon: enters left edge -> weaves up tree -> exits right edge
const RIBBON_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aUv;       // u0, v0, u1, v1
layout(location = 2) in vec4 aAltUv;    // scrambled u0, v0, u1, v1
layout(location = 3) in vec4 aMeta;     // normIdx, phase, tone, isColor

uniform float uTime;
uniform float uMotion;
uniform float uCosY;
uniform float uSinY;
uniform float uCosX;
uniform float uSinX;
uniform float uFocal;
uniform float uCamScale;
uniform float uYMid;
uniform float uTreeHeight;
uniform float uBaseRadius;
uniform float uFoliageStart;
uniform float uFoliageEnd;
uniform vec2 uPointer;
uniform float uHoverStrength;
uniform vec2 uViewport;
uniform float uFontWorld;
uniform float uQuadScale;
uniform vec3 uMint;
uniform vec3 uEmerald;
uniform vec3 uStarlight;

out vec2 vUv;
out vec3 vColor;
out float vAlpha;
out float vIsColor;

void main() {
  if (uMotion < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  // Synchronized with slower tree growth: joins base at 1.50s (tau=0.25), reaches crown at 5.05s (tau=0.96), exits right by ~8.6s
  float tauHead = max(0.0, uTime - 0.25) * 0.20;
  float span = 0.48;
  float tau = tauHead - aMeta.x * span;

  if (tau <= 0.0 || tau >= 1.58) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  float halfH = uTreeHeight * 0.5;
  vec2 screenPx;
  float tiltAngle = 0.0;
  float sizeScale = 1.0;

  if (tau < 0.25) {
    float k = tau / 0.25;
    float easeK = k * k * (3.0 - 2.0 * k);
    float wy = (uFoliageStart * uTreeHeight - halfH) - (1.0 - easeK) * 32.0 + aMeta.y * 5.0 * (1.0 - easeK);
    float r = uBaseRadius * 1.02;
    float wx = -r;
    float wz = 0.0;
    float x1 = wx * uCosY + wz * uSinY;
    float z1 = -wx * uSinY + wz * uCosY;
    float y2 = wy * uCosX - z1 * uSinX;
    float z2 = wy * uSinX + z1 * uCosX;
    float s = uFocal / max(40.0, uFocal - z2);
    vec2 joinPx = vec2(x1, y2 - uYMid) * s * uCamScale;
    float leftPx = -uViewport.x * 0.56;
    screenPx = vec2(mix(leftPx, joinPx.x, easeK), joinPx.y + sin(k * 6.283) * 24.0 * (1.0 - easeK));
    tiltAngle = (1.0 - easeK) * 0.22 * cos(k * 6.283);
    sizeScale = mix(1.12, 1.0, easeK);
  } else if (tau <= 0.96) {
    float k = (tau - 0.25) / 0.71;
    float u = mix(uFoliageStart, uFoliageEnd, k);
    float wy = u * uTreeHeight - halfH;
    float r = uBaseRadius * (1.02 - k * 0.92);
    float th = 3.14159265 + k * 3.5 * 6.2831853;
    float wx = r * cos(th);
    float wz = r * sin(th);

    float x1 = wx * uCosY + wz * uSinY;
    float z1 = -wx * uSinY + wz * uCosY;
    float y2 = wy * uCosX - z1 * uSinX;
    float z2 = wy * uSinX + z1 * uCosX;
    float s = uFocal / max(40.0, uFocal - z2);
    screenPx = vec2(x1, y2 - uYMid) * s * uCamScale;
    sizeScale = 0.85 + 0.26 * clamp(0.5 + 0.5 * z1 / uBaseRadius, 0.0, 1.0);
  } else {
    float k = (tau - 0.96) / 0.62;
    float wy = uFoliageEnd * uTreeHeight - halfH + k * 64.0 + sin(k * 4.8) * 22.0;
    float th = 3.14159265 + 3.5 * 6.2831853;
    float r = uBaseRadius * 0.10;
    float wx = r * cos(th);
    float wz = r * sin(th);
    float x1 = wx * uCosY + wz * uSinY;
    float z1 = -wx * uSinY + wz * uCosY;
    float y2 = wy * uCosX - z1 * uSinX;
    float z2 = wy * uSinX + z1 * uCosX;
    float s = uFocal / max(40.0, uFocal - z2);
    vec2 startPx = vec2(x1, y2 - uYMid) * s * uCamScale;
    float rightPx = uViewport.x * 0.58;
    screenPx = vec2(mix(startPx.x, rightPx, pow(k, 0.92)), startPx.y + sin(k * 4.7) * 26.0);
    tiltAngle = -0.20 * cos(k * 4.7);
    sizeScale = mix(0.88, 1.08, k);
  }

  float pxSize = uFontWorld * uQuadScale * uCamScale * sizeScale;
  float cs = cos(tiltAngle);
  float sn = sin(tiltAngle);
  vec2 rotCorner = vec2(aCorner.x * cs - aCorner.y * sn, aCorner.x * sn + aCorner.y * cs);
  vec2 finalPx = screenPx + rotCorner * pxSize;

  gl_Position = vec4(finalPx / (uViewport * 0.5), 0.0, 1.0);

  float stepT = floor(uTime * 11.0 + aMeta.y * 12.0);
  bool doScramble = (tau < 0.23 || tau > 1.00) && mod(stepT, 2.0) < 0.5;
  vec4 uvBox = doScramble ? aAltUv : aUv;
  vUv = vec2(mix(uvBox.x, uvBox.z, aCorner.x + 0.5), mix(uvBox.w, uvBox.y, aCorner.y + 0.5));

  float tailFade = smoothstep(0.0, 0.05, aMeta.x) * (1.0 - smoothstep(0.92, 1.0, aMeta.x));
  float edgeFade = smoothstep(0.0, 0.04, tau) * (1.0 - smoothstep(1.44, 1.58, tau));
  vAlpha = (0.72 + 0.28 * aMeta.z) * tailFade * edgeFade;
  vColor = mix(uEmerald, mix(uMint, uStarlight, 0.45), 0.55 + 0.45 * sin(aMeta.x * 18.0 - uTime * 3.2));
  vIsColor = aMeta.w;
}
`;

// Analytic 3D glossy baubles ("bubbles") with metallic band & faceted 5-point stars
const ORN_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aScreenRad;
layout(location = 2) in vec4 aMeta;
layout(location = 3) in vec4 aFX;

uniform vec2 uViewport;

out vec2 vLocal;
out vec3 vColor;
out float vShape;
out float vVis;
out float vFlash;
out float vTw;
out float vHover;
out float vRot;
out float vSwing;

void main() {
  float rad = aScreenRad.z;
  if (rad <= 0.1) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vVis = 0.0;
    return;
  }

  float scale = 1.65;
  vec2 px = aScreenRad.xy + aCorner * (rad * scale);
  vec2 ndc = (px / uViewport) * 2.0 - 1.0;
  ndc.y = -ndc.y;

  gl_Position = vec4(ndc, 0.0, 1.0);
  vLocal = aCorner * scale;
  vColor = aMeta.rgb;
  vShape = aMeta.w >= 2.0 ? 1.0 : 0.0;
  vVis = fract(aMeta.w) * 1.001;
  if (vVis < 0.01) vVis = 1.0;
  vFlash = aFX.x;
  vTw = aFX.y;
  vHover = aFX.z;
  vRot = aScreenRad.w;
  vSwing = aFX.w;
}
`;

const ORN_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec3 vColor;
in float vShape;
in float vVis;
in float vFlash;
in float vTw;
in float vHover;
in float vRot;
in float vSwing;

out vec4 fragColor;

float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

void main() {
  if (vShape < 0.5) {
    float cs = cos(vSwing * 0.45);
    float sn = sin(vSwing * 0.45);
    vec2 p = vLocal - vec2(0.0, -0.95);
    p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs) + vec2(0.0, -0.95);
    vec2 sp = p - vec2(0.0, 0.06);
    float d = length(sp);

    vec2 capP = p - vec2(0.0, -0.78);
    float capMask = (1.0 - smoothstep(0.14, 0.18, abs(capP.x))) * (1.0 - smoothstep(0.08, 0.12, abs(capP.y)));
    float ringD = abs(length(p - vec2(0.0, -0.94)) - 0.12);
    float ringMask = 1.0 - smoothstep(0.025, 0.045, ringD);
    vec3 goldCol = vec3(0.92, 0.78, 0.44);

    float sphereMask = 1.0 - smoothstep(0.78, 0.84, d);
    float rNorm = clamp(d / 0.81, 0.0, 1.0);
    float nz = sqrt(max(0.0, 1.0 - rNorm * rNorm));
    vec3 N = normalize(vec3(sp.x / 0.81, -sp.y / 0.81, nz));
    vec3 L = normalize(vec3(-0.48, 0.52, 0.71));
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 H = normalize(L + V);

    float diff = max(0.0, dot(N, L));
    float spec = pow(max(0.0, dot(N, H)), 42.0);
    float rimBounce = pow(max(0.0, dot(N, normalize(vec3(0.5, -0.5, 0.3)))), 3.0) * 0.25;
    float fresnel = pow(1.0 - nz, 2.5);

    // Subtle metallic gold equatorial filigree band around the glass sphere
    float eqBand = 1.0 - smoothstep(0.06, 0.10, abs(sp.y));
    vec3 baseTint = mix(vColor, goldCol, eqBand * 0.55);

    vec3 body = baseTint * (0.26 + 0.74 * diff)
              + vec3(1.0) * (spec * 0.96)
              + vec3(0.4, 1.0, 0.75) * rimBounce
              + mix(vColor, vec3(0.75, 1.0, 0.90), 0.5) * (fresnel * 0.45);
    body += vColor * (vFlash * 0.45 + vHover * 0.25);

    float aura = exp(-d * d * 2.2) * (0.14 + 0.35 * vFlash + 0.25 * vHover);
    vec3 col = body * sphereMask + goldCol * max(capMask * (1.0 - sphereMask * 0.5), ringMask) + vColor * aura;
    float a = max(sphereMask, max(capMask, ringMask)) * vVis + aura * 0.55 * vVis;
    a = clamp(a, 0.0, 1.0);
    if (a < 0.006) discard;
    fragColor = vec4(col * a, a);
  } else {
    float cs = cos(vRot);
    float sn = sin(vRot);
    vec2 sp = vec2(vLocal.x * cs - vLocal.y * sn, vLocal.x * sn + vLocal.y * cs);
    float sd = sdStar5(vec2(sp.x, -sp.y), 0.78, 0.45);
    float mask = 1.0 - smoothstep(-0.03, 0.03, sd);
    float bevel = clamp(0.68 - sd * 2.2, 0.0, 1.0);
    float d = length(vLocal);
    float halo = exp(-d * d * 2.5) * (0.24 + 0.34 * vTw + 0.45 * vFlash + 0.28 * vHover);

    vec3 starCol = mix(vColor, vec3(1.0, 0.98, 0.92), bevel * 0.60) * mask;
    vec3 col = (starCol + vColor * halo) * vVis;
    float a = clamp((mask + halo * 0.75) * vVis, 0.0, 1.0);
    if (a < 0.006) discard;
    fragColor = vec4(col, a);
  }
}
`;

// Fiery golden-amber embers slowly lighting up and rising in thermal spirals
const EMBER_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPosRad;   // rad, yBase, theta, speedY
layout(location = 2) in vec4 aAnim;     // swirlSpeed, size, phase, tIgnite
layout(location = 3) in vec4 aColor;    // r, g, b, 0

uniform float uTime;
uniform float uMotion;
uniform float uCosY;
uniform float uSinY;
uniform float uCosX;
uniform float uSinX;
uniform float uFocal;
uniform float uCamScale;
uniform float uYMid;
uniform float uTreeHeight;
uniform float uEmberStrength;
uniform vec2 uViewport;

out vec2 vLocal;
out vec3 vColor;
out float vAlpha;

void main() {
  float age = uTime - aAnim.w;
  if (age <= 0.0 || uEmberStrength <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  // Slow gradual kindling over 1.2s per ember
  float ignite = smoothstep(0.0, 1.2, age);
  float halfH = uTreeHeight * 0.5;
  float spanH = uTreeHeight * 0.92;
  float travel = age * aPosRad.w * uMotion;
  float wy = mod(aPosRad.y + halfH + travel, spanH) - halfH;
  float wrapFade = smoothstep(-halfH, -halfH + 45.0, wy) * (1.0 - smoothstep(halfH - 65.0, halfH - 5.0, wy));

  float th = aPosRad.z + age * aAnim.x * uMotion;
  float wobbleR = aPosRad.x + sin(uTime * 1.3 + aAnim.z) * 10.0 * uMotion;
  float wx = wobbleR * cos(th);
  float wz = wobbleR * sin(th);

  float x1 = wx * uCosY + wz * uSinY;
  float z1 = -wx * uSinY + wz * uCosY;
  float y2 = wy * uCosX - z1 * uSinX;
  float z2 = wy * uSinX + z1 * uCosX;
  float s = uFocal / max(40.0, uFocal - z2);

  float pulse = 0.55 + 0.45 * sin(uTime * 2.8 + aAnim.z * 3.0);
  float rPx = aAnim.y * uCamScale * s * (2.6 + 1.1 * pulse);
  vec2 px = vec2(x1, y2 - uYMid) * s * uCamScale + aCorner * rPx;

  gl_Position = vec4(px / (uViewport * 0.5), 0.0, 1.0);
  vLocal = aCorner;
  vColor = aColor.rgb;
  vAlpha = ignite * wrapFade * (0.45 + 0.55 * pulse) * uEmberStrength;
}
`;

const EMBER_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec3 vColor;
in float vAlpha;
out vec4 fragColor;

void main() {
  float d = length(vLocal);
  if (d > 1.0) discard;
  float glow = exp(-d * d * 4.5) * 0.62;
  float core = exp(-d * d * 28.0) * 0.95;
  vec3 col = vColor * glow + mix(vColor, vec3(1.0, 0.96, 0.85), 0.72) * core;
  float a = (glow + core) * vAlpha;
  fragColor = vec4(col * a, a);
}
`;

const BULB_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPosSize;
layout(location = 2) in vec4 aColorLvl;

uniform float uTime;
uniform float uMotion;
uniform float uCosY;
uniform float uSinY;
uniform float uCosX;
uniform float uSinX;
uniform float uFocal;
uniform float uCamScale;
uniform float uYMid;
uniform float uFaceRange;
uniform vec2 uViewport;

out vec2 vLocal;
out vec3 vColor;
out float vLevel;
out float vVis;

void main() {
  float lvl = aColorLvl.w;
  if (lvl < 0.02) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLevel = 0.0;
    return;
  }

  float radial = 1.0 + uMotion * 0.006 * sin(uTime * 0.8);
  float wx = aPosSize.x * radial;
  float wy = aPosSize.y;
  float wz = aPosSize.z * radial;

  float x1 = wx * uCosY + wz * uSinY;
  float z1 = -wx * uSinY + wz * uCosY;
  float y2 = wy * uCosX - z1 * uSinX;
  float z2 = wy * uSinX + z1 * uCosX;
  float s = uFocal / max(40.0, uFocal - z2);

  float face = clamp(0.5 + (0.5 * z1) / uFaceRange, 0.0, 1.0);
  float vis = 0.16 + 0.84 * smoothstep(0.2, 0.85, face);

  float rPx = aPosSize.w * uCamScale * s * (3.4 + 1.5 * lvl);
  vec2 centerPx = vec2(x1, y2 - uYMid) * s * uCamScale;
  vec2 px = centerPx + aCorner * rPx;

  gl_Position = vec4(px / (uViewport * 0.5), 0.0, 1.0);
  vLocal = aCorner;
  vColor = aColorLvl.rgb;
  vLevel = lvl;
  vVis = vis;
}
`;

const BULB_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in vec3 vColor;
in float vLevel;
in float vVis;
out vec4 fragColor;

void main() {
  float d = length(vLocal);
  if (d > 1.0) discard;
  float halo = exp(-d * d * 5.0) * 0.55;
  float core = exp(-d * d * 38.0) * 1.0;
  vec3 rgb = vColor * halo + mix(vColor, vec3(0.97, 1.0, 0.96), 0.75) * core;
  float strength = min(1.0, vLevel) * vVis;
  fragColor = vec4(rgb * strength, strength * (halo + core));
}
`;

const APEX_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
uniform vec2 uCenterNdc;
uniform vec2 uSizeNdc;
out vec2 vLocal;
void main() {
  gl_Position = vec4(uCenterNdc + aCorner * uSizeNdc, 0.0, 1.0);
  vLocal = aCorner;
}
`;

const APEX_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
uniform float uLevel;
uniform float uAngle;
uniform vec3 uStarColor;
uniform vec3 uEmerald;
uniform vec3 uMint;
out vec4 fragColor;

float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

void main() {
  float d = length(vLocal);
  if (d > 1.0) discard;

  float emeraldHalo = exp(-d * d * 3.6) * 0.28;
  float warmHalo = exp(-d * d * 10.5) * 0.56;

  float hStreak = exp(-abs(vLocal.y) * 30.0) * exp(-vLocal.x * vLocal.x * 3.4) * 0.34;
  float vStreak = exp(-abs(vLocal.x) * 36.0) * exp(-vLocal.y * vLocal.y * 4.5) * 0.18;
  // Diagonal subtle 4-ray starlight flare
  vec2 diag = vec2(vLocal.x * 0.7071 - vLocal.y * 0.7071, vLocal.x * 0.7071 + vLocal.y * 0.7071);
  float diagFlare = (exp(-abs(diag.x) * 42.0) * exp(-diag.y * diag.y * 10.0)
                   + exp(-abs(diag.y) * 42.0) * exp(-diag.x * diag.x * 10.0)) * 0.16;

  float cs = cos(uAngle);
  float sn = sin(uAngle);
  vec2 sp = vec2(vLocal.x * cs - vLocal.y * sn, vLocal.x * sn + vLocal.y * cs);
  float starSd = sdStar5(sp, 0.23, 0.44);
  float starMask = 1.0 - smoothstep(-0.012, 0.014, starSd);
  float starBevel = clamp(0.70 - starSd * 3.2, 0.0, 1.0);
  float hotCore = exp(-d * d * 68.0) * 0.82;

  vec3 glowCol = uEmerald * emeraldHalo + uStarColor * (warmHalo + diagFlare) + uMint * (hStreak + vStreak);
  vec3 starCol = mix(uStarColor, vec3(1.0, 0.99, 0.94), starBevel * 0.7) * starMask + vec3(0.97, 1.0, 0.97) * hotCore;
  vec3 col = (glowCol + starCol) * min(uLevel, 1.5);
  float a = clamp((emeraldHalo + warmHalo + hStreak + vStreak + diagFlare + starMask + hotCore) * min(uLevel, 1.25), 0.0, 1.0);
  fragColor = vec4(col, a);
}
`;

const BRIGHT_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  float lum = max(c.r, max(c.g, c.b));
  float w = smoothstep(0.46, 0.94, lum);
  fragColor = vec4(c * w, 1.0);
}
`;

const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uStep;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 sum = texture(uTex, vUv).rgb * 0.227027;
  sum += texture(uTex, vUv + uStep * 1.384615).rgb * 0.316216;
  sum += texture(uTex, vUv - uStep * 1.384615).rgb * 0.316216;
  sum += texture(uTex, vUv + uStep * 3.230769).rgb * 0.070270;
  sum += texture(uTex, vUv - uStep * 3.230769).rgb * 0.070270;
  fragColor = vec4(sum, 1.0);
}
`;

const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloomQ;
uniform sampler2D uBloomE;
uniform float uHasBloomQ;
uniform float uHasBloomE;
uniform vec3 uBg;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 col = texture(uScene, vUv).rgb;
  if (uHasBloomQ > 0.5) col += texture(uBloomQ, vUv).rgb * 0.44;
  if (uHasBloomE > 0.5) col += texture(uBloomE, vUv).rgb * 0.36;

  vec2 d = vUv - 0.5;
  float vig = smoothstep(0.28, 0.85, length(d));
  col = mix(col, uBg, vig * 0.80);

  col = col / (1.0 + 0.08 * col);
  fragColor = vec4(col, 1.0);
}
`;

const VIGNETTE_FS = `#version 300 es
precision highp float;
uniform vec3 uBg;
in vec2 vUv;
out vec4 fragColor;
void main() {
  float vig = smoothstep(0.28, 0.85, length(vUv - 0.5));
  float a = vig * 0.80;
  fragColor = vec4(uBg * a, a);
}
`;

/* ------------------------------ Renderer ------------------------------ */

export class Renderer {
  constructor(canvas, config, lighting, starfield) {
    this.canvas = canvas;
    this.config = config;
    this.lighting = lighting;
    this.starfield = starfield;
    this.tree = null;

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.quality = 2;
    this.camera = makeCamera();
    this.projected = { x: 0, y: 0, s: 1, z1: 0, z2: 0 };
    this.vec = { x: 0, y: 0, z: 0 };
    this.faceRange = config.tree.baseRadius * 1.05;
    this.treePixelHeight = 0;
    this.giftPts = Array.from({ length: 16 }, () => ({ x: 0, y: 0 }));
    this.shadowPts = Array.from({ length: 4 }, () => ({ x: 0, y: 0, s: 1, z1: 0, z2: 0 }));

    this.atlas = new GlyphAtlas();
    this.starVersion = -1;

    this.depths = new Float32Array(0);
    this.sortedIndices = new Int32Array(0);
    this.sortedIdsFloat = new Float32Array(0);
    this.fxArr = new Float32Array(0);
    this.fyArr = new Float32Array(0);
    this.fzArr = new Float32Array(0);
    // Generous static buffer for gifts (shadows + body + lid + shadow band + ribbons + bows)
    this.giftVerts = new Float32Array(32 * 44 * 6 * 6);
    this.giftVertCount = 0;

    const c = config.colors;
    this.rgbBg = hexToRgb(c.background).map((v) => v / 255);
    this.pal = [c.forest, c.darkEmerald, c.emerald, c.mint, c.starlight].map((h) => hexToRgb(h).map((v) => v / 255));
    this.barkPal = c.bark.map((h) => hexToRgb(h).map((v) => v / 255));
    this.starColor = hexToRgb(c.topStar).map((v) => v / 255);
    this.lightColors = c.lights.map((h) => hexToRgb(h).map((v) => v / 255));

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      depth: true,
      antialias: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
    });

    if (gl) {
      this.mode = 'webgl2';
      this.gl = gl;
      this.initGL();
    } else {
      this.mode = '2d';
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.c2dOrder = [];
      this.c2dItems = [];
      this.vignette = null;
    }
  }

  initGL() {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    this.prog = {
      star: createProgram(gl, STAR_VS, STAR_FS),
      atmos: createProgram(gl, QUAD_VS, ATMOS_FS),
      gift: createProgram(gl, GIFT_VS, GIFT_FS),
      wood: createProgram(gl, WOOD_VS, WOOD_FS),
      glyph: createProgram(gl, GLYPH_VS, GLYPH_FS),
      ribbon: createProgram(gl, RIBBON_VS, GLYPH_FS),
      orn: createProgram(gl, ORN_VS, ORN_FS),
      ember: createProgram(gl, EMBER_VS, EMBER_FS),
      bulb: createProgram(gl, BULB_VS, BULB_FS),
      apex: createProgram(gl, APEX_VS, APEX_FS),
      bright: createProgram(gl, QUAD_VS, BRIGHT_FS),
      blur: createProgram(gl, QUAD_VS, BLUR_FS),
      composite: createProgram(gl, QUAD_VS, COMPOSITE_FS),
      vignette: createProgram(gl, QUAD_VS, VIGNETTE_FS),
    };

    this.fsVao = gl.createVertexArray();
    gl.bindVertexArray(this.fsVao);
    const fsBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fsBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.giftVao = gl.createVertexArray();
    gl.bindVertexArray(this.giftVao);
    this.giftBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.giftBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.giftVerts.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);

    this.woodVao = gl.createVertexArray();
    gl.bindVertexArray(this.woodVao);
    this.woodBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.woodBuf);
    const woodStride = 11 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, woodStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, woodStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, woodStride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, woodStride, 36);

    const gQuadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gQuadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);

    this.glyphBackVao = gl.createVertexArray();
    gl.bindVertexArray(this.glyphBackVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gQuadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.glyphBackIdBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphBackIdBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    this.glyphFrontVao = gl.createVertexArray();
    gl.bindVertexArray(this.glyphFrontVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gQuadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.glyphFrontIdBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphFrontIdBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    this.ribbonVao = gl.createVertexArray();
    gl.bindVertexArray(this.ribbonVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gQuadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.ribbonInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonInstBuf);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(k + 1);
      gl.vertexAttribPointer(k + 1, 4, gl.FLOAT, false, 48, k * 16);
      gl.vertexAttribDivisor(k + 1, 1);
    }

    this.ornVao = gl.createVertexArray();
    gl.bindVertexArray(this.ornVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fsBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.ornInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ornInstBuf);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(k + 1);
      gl.vertexAttribPointer(k + 1, 4, gl.FLOAT, false, 48, k * 16);
      gl.vertexAttribDivisor(k + 1, 1);
    }

    this.emberVao = gl.createVertexArray();
    gl.bindVertexArray(this.emberVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fsBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.emberInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.emberInstBuf);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(k + 1);
      gl.vertexAttribPointer(k + 1, 4, gl.FLOAT, false, 48, k * 16);
      gl.vertexAttribDivisor(k + 1, 1);
    }

    this.starVao = gl.createVertexArray();
    gl.bindVertexArray(this.starVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fsBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.starInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starInstBuf);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(k + 1);
      gl.vertexAttribPointer(k + 1, 4, gl.FLOAT, false, 48, k * 16);
      gl.vertexAttribDivisor(k + 1, 1);
    }

    this.bulbVao = gl.createVertexArray();
    gl.bindVertexArray(this.bulbVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fsBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.bulbInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bulbInstBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(null);

    this.atlasTex = gl.createTexture();
    this.glyphDataTex = gl.createTexture();
    this.fbos = null;
    this.cacheUniforms();
  }

  cacheUniforms() {
    const gl = this.gl;
    this.u = {};
    for (const [name, p] of Object.entries(this.prog)) {
      this.u[name] = {};
      const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < count; i++) {
        const info = gl.getActiveUniform(p, i);
        if (!info) continue;
        const cleanName = info.name.replace(/\[0\]$/, '');
        this.u[name][cleanName] = gl.getUniformLocation(p, cleanName);
      }
    }
  }

  /** Rebuilds the glyph atlas seamlessly when a web font finishes loading asynchronously. */
  refreshAtlas() {
    if (!this.tree) return;
    this.atlas.signature = '';
    this.atlas.build(this.tree.stream);
    if (this.mode === 'webgl2') {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
  }

  setTree(tree) {
    this.tree = tree;
    this.lighting.setBulbs(tree.bulbs);

    const chars = tree.chars;
    const n = chars.length;

    if (this.depths.length !== n) {
      this.depths = new Float32Array(n);
      this.sortedIndices = new Int32Array(n);
      this.sortedIdsFloat = new Float32Array(n);
      this.fxArr = new Float32Array(n);
      this.fyArr = new Float32Array(n);
      this.fzArr = new Float32Array(n);
    }

    for (let i = 0; i < n; i++) {
      this.fxArr[i] = chars[i].fx;
      this.fyArr[i] = chars[i].fy;
      this.fzArr[i] = chars[i].fz;
    }

    const rebuiltAtlas = this.atlas.build(tree.stream);

    if (this.mode === 'webgl2') {
      const gl = this.gl;
      if (rebuiltAtlas) {
        gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }

      const texW = GLYPHS_PER_ROW * GLYPH_TEXELS;
      const texH = Math.max(1, Math.ceil(n / GLYPHS_PER_ROW));
      const data = new Float32Array(texW * texH * 4);

      for (let i = 0; i < n; i++) {
        const c = chars[i];
        const uv = this.atlas.get(c.glyph);
        const altUv = this.atlas.get(c.altGlyph || c.glyph);
        const col = (i & 31) * GLYPH_TEXELS;
        const row = i >> 5;
        let base = (row * texW + col) * 4;

        data[base++] = c.fx; data[base++] = c.fy; data[base++] = c.fz; data[base++] = c.tAppear;
        data[base++] = c.tx; data[base++] = c.ty; data[base++] = c.tz; data[base++] = c.flight;
        data[base++] = c.ux; data[base++] = c.uy; data[base++] = c.uz; data[base++] = c.u;
        data[base++] = c.nx; data[base++] = c.ny; data[base++] = c.nz; data[base++] = c.bt;
        data[base++] = uv.u0; data[base++] = uv.v0; data[base++] = uv.u1; data[base++] = uv.v1;
        data[base++] = c.phase; data[base++] = c.sparkFreq; data[base++] = c.sparkles; data[base++] = c.tone;
        data[base++] = c.taper; data[base++] = c.angle; data[base++] = c.tint; data[base++] = c.lightIdx;
        data[base++] = c.lightW; data[base++] = uv.isColor; data[base++] = 0; data[base++] = 0;
        data[base++] = altUv.u0; data[base++] = altUv.v0; data[base++] = altUv.u1; data[base++] = altUv.v1;
      }

      gl.bindTexture(gl.TEXTURE_2D, this.glyphDataTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, texW, texH, 0, gl.RGBA, gl.FLOAT, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphBackIdBuf);
      gl.bufferData(gl.ARRAY_BUFFER, n * 4, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphFrontIdBuf);
      gl.bufferData(gl.ARRAY_BUFFER, n * 4, gl.DYNAMIC_DRAW);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.woodBuf);
      gl.bufferData(gl.ARRAY_BUFFER, tree.woodVerts || new Float32Array(0), gl.STATIC_DRAW);

      // Ribbon streamer static buffer
      const rc = tree.ribbonChars || [];
      const rData = new Float32Array(Math.max(1, rc.length) * 12);
      for (let i = 0; i < rc.length; i++) {
        const rItem = rc[i];
        const uv = this.atlas.get(rItem.glyph);
        const altUv = this.atlas.get(rItem.altGlyph || rItem.glyph);
        const o = i * 12;
        rData[o] = uv.u0; rData[o + 1] = uv.v0; rData[o + 2] = uv.u1; rData[o + 3] = uv.v1;
        rData[o + 4] = altUv.u0; rData[o + 5] = altUv.v0; rData[o + 6] = altUv.u1; rData[o + 7] = altUv.v1;
        rData[o + 8] = rItem.index / Math.max(1, rItem.count - 1);
        rData[o + 9] = rItem.phase;
        rData[o + 10] = rItem.tone;
        rData[o + 11] = uv.isColor;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonInstBuf);
      gl.bufferData(gl.ARRAY_BUFFER, rData, gl.STATIC_DRAW);

      // Embers static buffer
      const em = tree.embers || [];
      const eData = new Float32Array(Math.max(1, em.length) * 12);
      for (let i = 0; i < em.length; i++) {
        const e = em[i];
        const o = i * 12;
        eData[o] = e.rad; eData[o + 1] = e.yBase; eData[o + 2] = e.theta; eData[o + 3] = e.speedY;
        eData[o + 4] = e.swirlSpeed; eData[o + 5] = e.size; eData[o + 6] = e.phase; eData[o + 7] = e.tIgnite;
        eData[o + 8] = e.rgb[0]; eData[o + 9] = e.rgb[1]; eData[o + 10] = e.rgb[2]; eData[o + 11] = 0;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.emberInstBuf);
      gl.bufferData(gl.ARRAY_BUFFER, eData, gl.STATIC_DRAW);

      const nb = tree.bulbs.length;
      this.bulbData = new Float32Array(nb * 8);
      for (let i = 0; i < nb; i++) {
        const b = tree.bulbs[i];
        const rgb = this.lightColors[b.color];
        const o = i * 8;
        this.bulbData[o] = b.fx;
        this.bulbData[o + 1] = b.fy;
        this.bulbData[o + 2] = b.fz;
        this.bulbData[o + 3] = b.size;
        this.bulbData[o + 4] = rgb[0];
        this.bulbData[o + 5] = rgb[1];
        this.bulbData[o + 6] = rgb[2];
        this.bulbData[o + 7] = 0;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bulbInstBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.bulbData, gl.DYNAMIC_DRAW);

      const no = tree.ornaments.length;
      this.ornData = new Float32Array(Math.max(1, no) * 12);
      this.ornBack = [];
      this.ornFront = [];
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ornInstBuf);
      gl.bufferData(gl.ARRAY_BUFFER, Math.max(1, no) * 48, gl.DYNAMIC_DRAW);
    } else {
      this.c2dItems = chars.map((c, idx) => ({
        ...c,
        idx,
        sx: 0, sy: 0, depth: 0, face: 0, px: 0, lit: 0,
        ax: 1, ay: 0, bx: 0, by: 1, edge: 1,
        alpha: 0, colorT: 0, sizeBoost: 1, visible: false,
      }));
      this.c2dOrder = this.c2dItems.slice();
    }
  }

  setQuality(level) {
    this.quality = clamp(level, 0, QUALITY.length - 1);
  }

  resize(width, height, devicePixelRatio) {
    const maxDpr = this.config.performance?.maxDpr ?? 1.5;
    const dpr = Math.min(devicePixelRatio || 1, maxDpr, QUALITY[this.quality].dprCap);
    const cw = Math.max(1, Math.round(width * dpr));
    const ch = Math.max(1, Math.round(height * dpr));

    const sameSize = width === this.width && height === this.height && dpr === this.dpr;
    this.width = width;
    this.height = height;
    this.dpr = dpr;

    if (!sameSize) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }

    const t = this.config.tree;
    const extent = t.height * Math.cos(t.tilt) + t.baseRadius * Math.sin(t.tilt);
    let baseScale = (height * t.viewportFill) / extent;
    const widthPad = width < 640 ? 0.80 / (2 * t.baseRadius * 1.18) : 0.90 / (2 * t.baseRadius * 1.12);
    baseScale = Math.min(baseScale, width * widthPad);

    const cam = this.camera;
    cam.focal = t.cameraDistance;
    cam.baseScale = baseScale;
    cam.scale = baseScale;
    cam.cx = width / 2;
    cam.cy = height / 2;
    cam.yMid = -(t.baseRadius * Math.sin(t.tilt)) * 0.48;
    this.treePixelHeight = extent * baseScale;

    if (this.mode === 'webgl2') {
      this.rebuildBloomTargets(cw, ch);
    } else if (!sameSize) {
      this.buildFallbackVignette(width, height);
    }
    return !sameSize;
  }

  rebuildBloomTargets(cw, ch) {
    const gl = this.gl;
    const bloomMode = QUALITY[this.quality].bloom;

    if (this.fbos) {
      for (const rt of Object.values(this.fbos)) {
        if (!rt) continue;
        gl.deleteFramebuffer(rt.fbo);
        gl.deleteTexture(rt.tex);
        if (rt.depthRb) gl.deleteRenderbuffer(rt.depthRb);
      }
      this.fbos = null;
    }
    if (bloomMode === 0) return;

    const qw = Math.max(2, Math.round(cw / 4));
    const qh = Math.max(2, Math.round(ch / 4));
    const ew = Math.max(2, Math.round(cw / 8));
    const eh = Math.max(2, Math.round(ch / 8));

    const scene = createRenderTarget(gl, cw, ch, true);
    const qA = createRenderTarget(gl, qw, qh);
    const qB = createRenderTarget(gl, qw, qh);
    const eA = bloomMode >= 2 ? createRenderTarget(gl, ew, eh) : null;
    const eB = bloomMode >= 2 ? createRenderTarget(gl, ew, eh) : null;

    if (!scene || !qA || !qB) {
      for (const rt of [scene, qA, qB, eA, eB]) {
        if (!rt) continue;
        gl.deleteFramebuffer(rt.fbo);
        gl.deleteTexture(rt.tex);
        if (rt.depthRb) gl.deleteRenderbuffer(rt.depthRb);
      }
      this.fbos = null;
      return;
    }

    this.fbos = { scene, qA, qB, eA, eB };
  }

  uploadStarsIfNeeded() {
    if (this.starVersion === this.starfield.version) return;
    this.starVersion = this.starfield.version;
    const gl = this.gl;
    const stars = this.starfield.stars;
    const data = new Float32Array(stars.length * 12);
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const o = i * 12;
      data[o] = s.x; data[o + 1] = s.y; data[o + 2] = s.depth; data[o + 3] = s.radius;
      data[o + 4] = s.brightness; data[o + 5] = s.frequency; data[o + 6] = s.phase; data[o + 7] = s.phase2;
      data[o + 8] = s.delay; data[o + 9] = s.rgb[0]; data[o + 10] = s.rgb[1]; data[o + 11] = s.rgb[2];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starInstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  }

  pushGiftQuad(ax, ay, bx, by, cx, cy, dx, dy, r, g, b, a) {
    let idx = this.giftVertCount * 6;
    const v = this.giftVerts;
    if (idx + 36 > v.length) return;
    v[idx++] = ax; v[idx++] = ay; v[idx++] = r; v[idx++] = g; v[idx++] = b; v[idx++] = a;
    v[idx++] = bx; v[idx++] = by; v[idx++] = r; v[idx++] = g; v[idx++] = b; v[idx++] = a;
    v[idx++] = cx; v[idx++] = cy; v[idx++] = r; v[idx++] = g; v[idx++] = b; v[idx++] = a;
    v[idx++] = ax; v[idx++] = ay; v[idx++] = r; v[idx++] = g; v[idx++] = b; v[idx++] = a;
    v[idx++] = cx; v[idx++] = cy; v[idx++] = r; v[idx++] = g; v[idx++] = b; v[idx++] = a;
    v[idx++] = dx; v[idx++] = dy; v[idx++] = r; v[idx++] = g; v[idx++] = b; v[idx++] = a;
    this.giftVertCount += 6;
  }

  pushBand(a, b, d, u0, u1, v0, v1, r, gr, bl, al) {
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = d.x - a.x;
    const vy = d.y - a.y;
    this.pushGiftQuad(
      a.x + ux * u0 + vx * v0, a.y + uy * u0 + vy * v0,
      a.x + ux * u1 + vx * v0, a.y + uy * u1 + vy * v0,
      a.x + ux * u1 + vx * v1, a.y + uy * u1 + vy * v1,
      a.x + ux * u0 + vx * v1, a.y + uy * u0 + vy * v1,
      r, gr, bl, al,
    );
  }

  drawBoxCuboid(cx, cy, cz, w, h, d, rot, rgb, rib, boost, al, hasShadowBand) {
    const { camera: cam, vec, projected: out, giftPts: pts } = this;
    const hw = w * 0.5;
    const hd = d * 0.5;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);

    for (let i = 0; i < 8; i++) {
      const lx = (i & 1 ? 1 : -1) * hw;
      const lz = (i & 2 ? 1 : -1) * hd;
      projectPoint(cam, cx + lx * cs - lz * sn, cy + (i & 4 ? h : 0), cz + lx * sn + lz * cs, out);
      pts[i].x = out.x;
      pts[i].y = out.y;
    }

    for (let fi = 0; fi < GIFT_FACES.length; fi++) {
      const face = GIFT_FACES[fi];
      const nxw = face.n[0] * cs - face.n[2] * sn;
      const nzw = face.n[0] * sn + face.n[2] * cs;
      rotateVector(cam, nxw, face.n[1], nzw, vec);
      if (vec.z <= 0.02) continue;

      const lambert = vec.x * LIGHT_DIR[0] + vec.y * LIGHT_DIR[1] + vec.z * LIGHT_DIR[2];
      const shade = (0.34 + 0.66 * (lambert > 0 ? lambert : 0) + (face.top ? 0.16 : 0)) * boost;
      const a = pts[face.idx[0]];
      const b = pts[face.idx[1]];
      const c = pts[face.idx[2]];
      const dd = pts[face.idx[3]];

      this.pushGiftQuad(
        a.x, a.y, b.x, b.y, c.x, c.y, dd.x, dd.y,
        Math.min(1, rgb[0] * shade), Math.min(1, rgb[1] * shade), Math.min(1, rgb[2] * shade), al,
      );

      // Subtle under-lid drop shadow band near top of base box
      if (hasShadowBand && !face.top) {
        this.pushBand(
          a, b, dd, 0, 1, 0.84, 1,
          Math.min(1, rgb[0] * shade * 0.45), Math.min(1, rgb[1] * shade * 0.45), Math.min(1, rgb[2] * shade * 0.45), al,
        );
      }

      const rs = shade + 0.13;
      const rr = Math.min(1, rib[0] * rs);
      const rg = Math.min(1, rib[1] * rs);
      const rb = Math.min(1, rib[2] * rs);
      this.pushBand(a, b, dd, 0.42, 0.58, 0, 1, rr, rg, rb, al);
      if (face.top) {
        this.pushBand(a, b, dd, 0, 1, 0.42, 0.58, rr, rg, rb, al);
      }
    }
  }

  buildGiftBatch(gifts) {
    const { camera: cam, projected: out } = this;
    this.giftVertCount = 0;

    for (let gi = 0; gi < gifts.length; gi++) {
      const g = gifts[gi];
      if (!g.visible || g.scale < 0.01) continue;

      const w = g.w * g.scale;
      const d = g.d * g.scale;
      const h = g.h * g.scale;
      const lidRatio = g.lidH ?? 0.22;
      const bodyH = h * (1 - lidRatio);
      const lidH = h * lidRatio;
      const boost = 1 + g.flash * 0.45 + g.hover * 0.22;
      const al = g.alpha;
      const cs = Math.cos(g.rot);
      const sn = Math.sin(g.rot);

      // Soft contact shadow on floor under ground boxes
      if (!g.parent) {
        const sw = w * 0.62;
        const sd = d * 0.62;
        const shAlpha = al * 0.42 * clamp(1 - (g.y - g.floorY) / 70, 0.15, 1);
        const sp = this.shadowPts;
        projectPoint(cam, g.x - sw * cs + sd * sn, g.floorY, g.z - sw * sn - sd * cs, sp[0]);
        projectPoint(cam, g.x + sw * cs + sd * sn, g.floorY, g.z + sw * sn - sd * cs, sp[1]);
        projectPoint(cam, g.x + sw * cs - sd * sn, g.floorY, g.z + sw * sn + sd * cs, sp[2]);
        projectPoint(cam, g.x - sw * cs - sd * sn, g.floorY, g.z - sw * sn + sd * cs, sp[3]);
        this.pushGiftQuad(sp[0].x, sp[0].y, sp[1].x, sp[1].y, sp[2].x, sp[2].y, sp[3].x, sp[3].y, 0.005, 0.015, 0.01, shAlpha);
      }

      // Base box + overhanging lid
      this.drawBoxCuboid(g.x, g.y, g.z, w, bodyH, d, g.rot, g.rgb, g.rgbRibbon, boost, al, true);
      this.drawBoxCuboid(g.x, g.y + bodyH * 0.96, g.z, w * 1.07, lidH, d * 1.07, g.rot, g.rgb, g.rgbRibbon, boost * 1.04, al, false);

      // Sculpted 3D ribbon bow on top of lid
      projectPoint(cam, g.x, g.y + h, g.z, out);
      const br = Math.min(g.w, g.d) * 0.24 * g.scale * cam.scale * out.s;
      if (br > 1.2) {
        const bx = out.x;
        const by = out.y - br * 0.22;
        const rib = g.rgbRibbon;
        const rr = Math.min(1, rib[0] * 1.16 * boost);
        const rg = Math.min(1, rib[1] * 1.16 * boost);
        const rb = Math.min(1, rib[2] * 1.16 * boost);
        // 4 bow loops (2 main, 2 subtle back) + knot
        this.pushGiftQuad(
          bx, by, bx - br * 0.95, by - br * 0.60, bx - br * 1.42, by - br * 0.05, bx - br * 0.62, by + br * 0.36,
          rr, rg, rb, al,
        );
        this.pushGiftQuad(
          bx, by, bx + br * 0.62, by + br * 0.36, bx + br * 1.42, by - br * 0.05, bx + br * 0.95, by - br * 0.60,
          rr, rg, rb, al,
        );
        this.pushGiftQuad(
          bx, by, bx - br * 0.55, by - br * 0.85, bx - br * 0.85, by - br * 0.38, bx - br * 0.2, by - br * 0.05,
          rr * 0.88, rg * 0.88, rb * 0.88, al,
        );
        this.pushGiftQuad(
          bx, by, bx + br * 0.2, by - br * 0.05, bx + br * 0.85, by - br * 0.38, bx + br * 0.55, by - br * 0.85,
          rr * 0.88, rg * 0.88, rb * 0.88, al,
        );
        const kr = br * 0.28;
        this.pushGiftQuad(
          bx - kr, by - kr * 0.72, bx + kr, by - kr * 0.72, bx + kr, by + kr * 0.72, bx - kr, by + kr * 0.72,
          rr * 0.82, rg * 0.82, rb * 0.82, al,
        );
      }
    }
  }

  render(state, dt = 1 / 60) {
    const tree = this.tree;
    if (!tree) return;

    const time = state.time;
    const starTime = Number.isFinite(state.starTime) ? state.starTime : time;
    const motion = state.reduced ? 0 : 1;

    const configuredParallax = this.config.interaction?.parallax;
    const parallax = (Number.isFinite(configuredParallax) ? configuredParallax : 0) * motion;
    const parX = (Number.isFinite(state.parX) ? state.parX : 0) * parallax;
    const parY = (Number.isFinite(state.parY) ? state.parY : 0) * parallax;

    const settle = motion * 0.08 * Math.exp(-time / 4.5);
    const introZoom = 1 - motion * 0.06 * Math.exp(-time / 3.8);
    const zoom = Number.isFinite(state.zoom) ? state.zoom : 1;
    const tilt = Number.isFinite(state.tilt) ? state.tilt : 0;

    const cam = this.camera;
    cam.scale = cam.baseScale * zoom * introZoom;
    updateCamera(cam, state.rotation + parX * 0.045, this.config.tree.tilt + tilt + settle + parY * 0.025);
    updateDecorations(tree, time, motion, dt);
    this.lighting.update(time, motion);

    const hoverAmt = (Number.isFinite(state.hoverAmt) ? state.hoverAmt : 0) * motion;
    const hoverX = Number.isFinite(state.hoverX) ? state.hoverX - this.width * 0.5 : 0;
    const hoverY = Number.isFinite(state.hoverY) ? this.height * 0.5 - state.hoverY : 0;

    if (this.mode === 'webgl2') {
      this.renderWebGL2(time, starTime, motion, parX, parY, hoverX, hoverY, hoverAmt);
    } else {
      this.renderCanvas2D(time, motion, parX, parY);
    }
  }

  renderWebGL2(time, starTime, motion, parX, parY, hoverX, hoverY, hoverAmt) {
    const gl = this.gl;
    const tree = this.tree;
    const cam = this.camera;
    const lighting = this.lighting;
    const bloomMode = QUALITY[this.quality].bloom;
    const useFbo = bloomMode > 0 && this.fbos;
    const out = this.projected;

    this.uploadStarsIfNeeded();

    const ornBack = this.ornBack;
    const ornFront = this.ornFront;
    ornBack.length = 0;
    ornFront.length = 0;

    for (let i = 0; i < tree.ornaments.length; i++) {
      const o = tree.ornaments[i];
      if (!o.visible) { o.hitPx = 0; continue; }
      projectPoint(cam, o.x, o.y, o.z, out);
      o.hx = out.x;
      o.hy = out.y;
      o.depth = out.z2;
      o.z1 = out.z1;
      o.face = clamp(0.5 + (0.5 * out.z1) / this.faceRange, 0, 1);
      o.radPx = o.size * cam.scale * out.s * o.scale;
      o.hitPx = Math.max(12, o.radPx * 1.45);
      if (out.z1 < 0) ornBack.push(o);
      else ornFront.push(o);
    }
    ornBack.sort((a, b) => a.depth - b.depth);
    ornFront.sort((a, b) => a.depth - b.depth);

    const giftBack = [];
    const giftFront = [];
    for (let i = 0; i < tree.gifts.length; i++) {
      const g = tree.gifts[i];
      if (!g.visible) { g.hitPx = 0; continue; }
      projectPoint(cam, g.x, g.y + g.h * 0.5 * g.scale, g.z, out);
      g.hx = out.x;
      g.hy = out.y;
      g.depth = out.z2;
      g.hitPx = Math.max(16, Math.max(g.w, g.h, g.d) * 0.65 * g.scale * cam.scale * out.s);
      if (out.z1 < 0) giftBack.push(g);
      else giftFront.push(g);
    }
    giftBack.sort((a, b) => a.depth - b.depth);
    giftFront.sort((a, b) => a.depth - b.depth);

    if (useFbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.scene.fbo);
      gl.viewport(0, 0, this.fbos.scene.width, this.fbos.scene.height);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    gl.clearColor(this.rgbBg[0], this.rgbBg[1], this.rgbBg[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);

    // 1. Starfield
    const starCount = this.starfield.stars.length;
    if (starCount > 0) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog.star);
      const us = this.u.star;
      gl.uniform2f(us.uViewport, this.width, this.height);
      gl.uniform1f(us.uTime, starTime);
      gl.uniform1f(us.uTwinkleSpeed, this.config.stars.twinkleSpeed);
      gl.uniform2f(us.uParallax, parX, parY);
      gl.bindVertexArray(this.starVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, starCount);
    }

    // 2. Atmospheric haze + floor reflection
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.prog.atmos);
    const ua = this.u.atmos;
    gl.bindVertexArray(this.fsVao);

    if (lighting.hazeLevel > 0.001) {
      const rx = (this.config.tree.baseRadius * cam.scale * 1.78) / this.width;
      const ry = (this.treePixelHeight * (cam.scale / cam.baseScale) * 0.66) / this.height;
      gl.uniform2f(ua.uCenter, cam.cx / this.width, 1.0 - cam.cy / this.height);
      gl.uniform2f(ua.uRadii, rx, ry);
      gl.uniform3fv(ua.uColor, this.pal[1]);
      gl.uniform1f(ua.uAlpha, 0.21 * lighting.hazeLevel);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    if (lighting.baseGlow > 0.001) {
      projectPoint(cam, 0, -this.config.tree.height / 2, 0, out);
      const rx = (this.config.tree.baseRadius * cam.scale * 1.42) / this.width;
      const ry = (rx * this.width * Math.sin(Math.max(0.12, this.config.tree.tilt)) * 1.14) / this.height;
      gl.uniform2f(ua.uCenter, out.x / this.width, 1.0 - out.y / this.height);
      gl.uniform2f(ua.uRadii, rx, ry);
      gl.uniform3fv(ua.uColor, this.pal[2]);
      gl.uniform1f(ua.uAlpha, 0.17 * lighting.baseGlow);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const drawOrnList = (list) => {
      if (!list.length) return;
      const oData = this.ornData;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const k = i * 12;
        const vis = 0.28 + 0.72 * smoothstep(0.1, 0.85, o.face);
        oData[k] = o.hx; oData[k + 1] = o.hy; oData[k + 2] = o.radPx; oData[k + 3] = o.rot;
        oData[k + 4] = o.rgb[0]; oData[k + 5] = o.rgb[1]; oData[k + 6] = o.rgb[2];
        oData[k + 7] = (o.shape === 1 ? 2 : 0) + clamp(vis, 0.02, 0.99);
        oData[k + 8] = o.flash; oData[k + 9] = o.tw; oData[k + 10] = o.hover; oData[k + 11] = o.swing;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ornInstBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, oData.subarray(0, list.length * 12));
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog.orn);
      gl.uniform2f(this.u.orn.uViewport, this.width, this.height);
      gl.bindVertexArray(this.ornVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length);
    };

    const drawGiftList = (list) => {
      if (!list.length) return;
      this.buildGiftBatch(list);
      if (this.giftVertCount === 0) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.giftBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.giftVerts.subarray(0, this.giftVertCount * 6));
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog.gift);
      gl.uniform2f(this.u.gift.uViewport, this.width, this.height);
      gl.bindVertexArray(this.giftVao);
      gl.drawArrays(gl.TRIANGLES, 0, this.giftVertCount);
    };

    // 3. Far-side gifts & ornaments
    drawGiftList(giftBack);
    drawOrnList(ornBack);

    // 4. O(N) back-to-front depth sort & 1-draw-call instanced typographic tree
    const n = tree.chars.length;
    const fxArr = this.fxArr;
    const fyArr = this.fyArr;
    const fzArr = this.fzArr;
    const depths = this.depths;
    const { cosY, sinY, cosX, sinX } = cam;

    for (let i = 0; i < n; i++) {
      const z1 = -fxArr[i] * sinY + fzArr[i] * cosY;
      depths[i] = fyArr[i] * sinX + z1 * cosX;
    }
    sortDepthIndices(depths, n, this.sortedIndices);
    const sortedIds = this.sortedIdsFloat;
    const order = this.sortedIndices;
    for (let i = 0; i < n; i++) {
      sortedIds[i] = order[i];
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphIdBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sortedIds);

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog.glyph);
    const ug = this.u.glyph;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.glyphDataTex);
    gl.uniform1i(ug.uGlyphData, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(ug.uAtlas, 1);

    gl.uniform1f(ug.uTime, time);
    gl.uniform1f(ug.uMotion, motion);
    gl.uniform1f(ug.uCosY, cosY);
    gl.uniform1f(ug.uSinY, sinY);
    gl.uniform1f(ug.uCosX, cosX);
    gl.uniform1f(ug.uSinX, sinX);
    gl.uniform1f(ug.uFocal, cam.focal);
    gl.uniform1f(ug.uCamScale, cam.scale);
    gl.uniform1f(ug.uYMid, cam.yMid);
    gl.uniform1f(ug.uFaceRange, this.faceRange);
    gl.uniform2f(ug.uViewport, this.width, this.height);
    gl.uniform1f(ug.uFontWorld, tree.fontWorld);
    gl.uniform1f(ug.uQuadScale, this.atlas.quadScale);
    gl.uniform1f(ug.uTreeHeight, this.config.tree.height);
    gl.uniform1f(ug.uBaseRadius, this.config.tree.baseRadius);
    gl.uniform1f(ug.uFoliageStart, this.config.tree.foliageStart);
    gl.uniform1f(ug.uFoliageEnd, this.config.tree.foliageEnd ?? 0.962);
    gl.uniform2f(ug.uPointer, hoverX, hoverY);
    gl.uniform1f(ug.uHoverStrength, hoverAmt);

    gl.uniform1f(ug.uAmbient, lighting.config.ambient);
    gl.uniform1f(ug.uGlowIntensity, lighting.config.glowIntensity);
    gl.uniform1f(ug.uApexLevel, lighting.apexLevel);
    gl.uniform1f(ug.uSparkEnv, lighting.sparkEnv);
    gl.uniform1f(ug.uWaveEnv, lighting.waveEnv);
    gl.uniform3fv(ug.uLightDir, LIGHT_DIR);
    gl.uniform1fv(ug.uBulbLevels, lighting.bulbLevels.subarray(0, MAX_BULBS));

    gl.uniform3fv(ug.uPal0, this.pal[0]);
    gl.uniform3fv(ug.uPal1, this.pal[1]);
    gl.uniform3fv(ug.uPal2, this.pal[2]);
    gl.uniform3fv(ug.uPal3, this.pal[3]);
    gl.uniform3fv(ug.uPal4, this.pal[4]);
    gl.uniform3fv(ug.uBark0, this.barkPal[0]);
    gl.uniform3fv(ug.uBark1, this.barkPal[1]);
    gl.uniform3fv(ug.uBark2, this.barkPal[2]);

    // Split back foliage (z2 < 0) and front foliage (z2 >= 0) around the solid 3D wooden trunk & branches
    let midSplit = n;
    for (let i = 0; i < n; i++) {
      if (depths[order[i]] >= 0) {
        midSplit = i;
        break;
      }
    }

    if (midSplit > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphBackIdBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sortedIds.subarray(0, midSplit));
      gl.bindVertexArray(this.glyphBackVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, midSplit);
    }

    // 4a. Solid 3D wooden trunk & bough branches (hardware depth test)
    const woodCount = tree.woodVertCount || 0;
    if (woodCount > 0) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(this.prog.wood);
      const uw = this.u.wood;
      gl.uniform1f(uw.uTime, time);
      gl.uniform1f(uw.uMotion, motion);
      gl.uniform1f(uw.uCosY, cosY);
      gl.uniform1f(uw.uSinY, sinY);
      gl.uniform1f(uw.uCosX, cosX);
      gl.uniform1f(uw.uSinX, sinX);
      gl.uniform1f(uw.uFocal, cam.focal);
      gl.uniform1f(uw.uCamScale, cam.scale);
      gl.uniform1f(uw.uYMid, cam.yMid);
      gl.uniform2f(uw.uViewport, this.width, this.height);
      gl.uniform3fv(uw.uLightDir, LIGHT_DIR);
      gl.uniform3fv(uw.uBark0, this.barkPal[0]);
      gl.uniform3fv(uw.uBark1, this.barkPal[1]);
      gl.uniform3fv(uw.uBark2, this.barkPal[2]);
      gl.uniform3fv(uw.uEmerald, this.pal[2]);
      gl.bindVertexArray(this.woodVao);
      gl.drawArrays(gl.TRIANGLES, 0, woodCount);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
    }

    if (midSplit < n) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog.glyph);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphFrontIdBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sortedIds.subarray(midSplit, n));
      gl.bindVertexArray(this.glyphFrontVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n - midSplit);
    }

    // 4b. Continuous flowing letter ribbon (leftmost screen -> weaves tree -> rightmost screen)
    const rcLen = tree.ribbonChars ? tree.ribbonChars.length : 0;
    if (rcLen > 0 && time < 11.2 && motion > 0) {
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.prog.ribbon);
      const ur = this.u.ribbon;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.uniform1i(ur.uAtlas, 1);
      gl.uniform1f(ur.uTime, time);
      gl.uniform1f(ur.uMotion, motion);
      gl.uniform1f(ur.uCosY, cosY);
      gl.uniform1f(ur.uSinY, sinY);
      gl.uniform1f(ur.uCosX, cosX);
      gl.uniform1f(ur.uSinX, sinX);
      gl.uniform1f(ur.uFocal, cam.focal);
      gl.uniform1f(ur.uCamScale, cam.scale);
      gl.uniform1f(ur.uYMid, cam.yMid);
      gl.uniform1f(ur.uTreeHeight, this.config.tree.height);
      gl.uniform1f(ur.uBaseRadius, this.config.tree.baseRadius);
      gl.uniform1f(ur.uFoliageStart, this.config.tree.foliageStart);
      gl.uniform1f(ur.uFoliageEnd, this.config.tree.foliageEnd ?? 0.962);
      gl.uniform2f(ur.uViewport, this.width, this.height);
      gl.uniform1f(ur.uFontWorld, tree.fontWorld * 1.15);
      gl.uniform1f(ur.uQuadScale, this.atlas.quadScale);
      gl.uniform3fv(ur.uMint, this.pal[3]);
      gl.uniform3fv(ur.uEmerald, this.pal[2]);
      gl.uniform3fv(ur.uStarlight, this.pal[4]);
      gl.bindVertexArray(this.ribbonVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, rcLen);
    }

    // 5. Front-side ornaments & gifts
    drawOrnList(ornFront);
    drawGiftList(giftFront);

    // 6. Helical fairy light pinpoints
    const nb = tree.bulbs.length;
    if (nb > 0 && lighting.config.fairyLights > 0.001) {
      const bData = this.bulbData;
      const levels = lighting.bulbLevels;
      for (let i = 0; i < nb; i++) {
        bData[i * 8 + 7] = levels[i];
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bulbInstBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, bData);

      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.prog.bulb);
      const ub = this.u.bulb;
      gl.uniform1f(ub.uTime, time);
      gl.uniform1f(ub.uMotion, motion);
      gl.uniform1f(ub.uCosY, cosY);
      gl.uniform1f(ub.uSinY, sinY);
      gl.uniform1f(ub.uCosX, cosX);
      gl.uniform1f(ub.uSinX, sinX);
      gl.uniform1f(ub.uFocal, cam.focal);
      gl.uniform1f(ub.uCamScale, cam.scale);
      gl.uniform1f(ub.uYMid, cam.yMid);
      gl.uniform1f(ub.uFaceRange, this.faceRange);
      gl.uniform2f(ub.uViewport, this.width, this.height);

      gl.bindVertexArray(this.bulbVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nb);
    }

    // 7. Slowly kindling fiery golden-amber embers
    const nEmbers = tree.embers ? tree.embers.length : 0;
    const emberStrength = lighting.config.embers ?? 1;
    if (nEmbers > 0 && emberStrength > 0.001) {
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.prog.ember);
      const ue = this.u.ember;
      gl.uniform1f(ue.uTime, time);
      gl.uniform1f(ue.uMotion, motion);
      gl.uniform1f(ue.uCosY, cosY);
      gl.uniform1f(ue.uSinY, sinY);
      gl.uniform1f(ue.uCosX, cosX);
      gl.uniform1f(ue.uSinX, sinX);
      gl.uniform1f(ue.uFocal, cam.focal);
      gl.uniform1f(ue.uCamScale, cam.scale);
      gl.uniform1f(ue.uYMid, cam.yMid);
      gl.uniform1f(ue.uTreeHeight, this.config.tree.height);
      gl.uniform1f(ue.uEmberStrength, emberStrength);
      gl.uniform2f(ue.uViewport, this.width, this.height);
      gl.bindVertexArray(this.emberVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nEmbers);
    }

    // 8. Analytic Apex Star (cradled closely above the slender spire tip)
    if (lighting.apexLevel > 0.01) {
      projectPoint(cam, 0, this.config.tree.height / 2 + 2, 0, out);
      const cxNdc = (out.x / this.width) * 2 - 1;
      const cyNdc = 1 - (out.y / this.height) * 2;
      const radiusPx = 78 * cam.scale * out.s * (0.78 + 0.22 * Math.min(lighting.apexLevel, 1.3));

      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.prog.apex);
      const ux = this.u.apex;
      gl.uniform2f(ux.uCenterNdc, cxNdc, cyNdc);
      gl.uniform2f(ux.uSizeNdc, (radiusPx * 2) / this.width, (radiusPx * 2) / this.height);
      gl.uniform1f(ux.uLevel, lighting.apexLevel);
      gl.uniform1f(ux.uAngle, motion * 0.1 * Math.sin(time * 0.6));
      gl.uniform3fv(ux.uStarColor, this.starColor);
      gl.uniform3fv(ux.uEmerald, this.pal[2]);
      gl.uniform3fv(ux.uMint, this.pal[3]);

      gl.bindVertexArray(this.fsVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // 9. Low-res GPU Bloom + Vignette Composite
    if (useFbo) {
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.fsVao);

      const { scene, qA, qB, eA, eB } = this.fbos;

      gl.bindFramebuffer(gl.FRAMEBUFFER, qA.fbo);
      gl.viewport(0, 0, qA.width, qA.height);
      gl.useProgram(this.prog.bright);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      gl.uniform1i(this.u.bright.uTex, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.useProgram(this.prog.blur);
      gl.uniform1i(this.u.blur.uTex, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, qB.fbo);
      gl.bindTexture(gl.TEXTURE_2D, qA.tex);
      gl.uniform2f(this.u.blur.uStep, 1.25 / qA.width, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, qA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, qB.tex);
      gl.uniform2f(this.u.blur.uStep, 0, 1.25 / qA.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (bloomMode >= 2 && eA && eB) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, eB.fbo);
        gl.viewport(0, 0, eB.width, eB.height);
        gl.bindTexture(gl.TEXTURE_2D, qA.tex);
        gl.uniform2f(this.u.blur.uStep, 1.6 / eA.width, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindFramebuffer(gl.FRAMEBUFFER, eA.fbo);
        gl.bindTexture(gl.TEXTURE_2D, eB.tex);
        gl.uniform2f(this.u.blur.uStep, 0, 1.6 / eA.height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(this.prog.composite);
      const uc = this.u.composite;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      gl.uniform1i(uc.uScene, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, qA.tex);
      gl.uniform1i(uc.uBloomQ, 1);
      gl.uniform1f(uc.uHasBloomQ, 1);

      if (bloomMode >= 2 && eA) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, eA.tex);
        gl.uniform1i(uc.uBloomE, 2);
        gl.uniform1f(uc.uHasBloomE, 1);
      } else {
        gl.uniform1f(uc.uHasBloomE, 0);
      }

      gl.uniform3fv(uc.uBg, this.rgbBg);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog.vignette);
      gl.uniform3fv(this.u.vignette.uBg, this.rgbBg);
      gl.bindVertexArray(this.fsVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.bindVertexArray(null);
  }

  /* -------------------- Canvas 2D Fallback Renderer ------------------- */

  buildFallbackVignette(width, height) {
    const longSide = 512;
    const k = longSide / Math.max(width, height);
    const w = Math.max(2, Math.round(width * k));
    const h = Math.max(2, Math.round(height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    const grad = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.hypot(w, h) * 0.55);
    grad.addColorStop(0, 'rgba(2,6,4,0)');
    grad.addColorStop(0.65, 'rgba(2,6,4,0.35)');
    grad.addColorStop(1, 'rgba(2,6,4,0.85)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    this.vignette = canvas;
  }

  renderCanvas2D(time, motion, parX, parY) {
    const { ctx, camera: cam, lighting, width, height, dpr, projected: out, vec } = this;
    const tree = this.tree;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.config.colors.background;
    ctx.fillRect(0, 0, width, height);

    this.starfield.draw(ctx, time, width, height, parX, parY);

    const items = this.c2dItems;
    const faceRange = this.faceRange;
    const fontWorld = tree.fontWorld;
    const breathe = motion * 0.006 * Math.sin(time * 0.8);

    for (let i = 0; i < items.length; i++) {
      const c = items[i];
      const age = time - c.tAppear;
      if (age <= 0) { c.visible = false; continue; }
      const p = age >= c.flight ? 1 : age / c.flight;
      const ease = easeOutCubic(p);
      const rem = 1 - ease;
      const fade = smoothstep(0, 0.22, p);

      const swirl = rem * 1.25 * motion;
      const csS = Math.cos(swirl);
      const snS = Math.sin(swirl);
      const radialGrow = 0.45 + 0.55 * ease;
      const ph = c.phase * TAU;
      const sway = c.tint === 1 ? 0 : motion * Math.sin(time * 0.7 + ph);
      const radialLive = 1 + breathe + sway * 0.011;

      const px0 = c.fx * radialGrow * radialLive;
      const pz0 = c.fz * radialGrow * radialLive;
      const wx = px0 * csS - pz0 * snS;
      const wz = px0 * snS + pz0 * csS;
      const wy = c.fy - rem * 38 * motion + (c.tint === 1 ? 0 : motion * 0.85 * Math.sin(time * 0.55 + ph * 1.7));

      c.visible = true;
      projectPoint(cam, wx, wy, wz, out);
      c.sx = out.x;
      c.sy = out.y;
      c.depth = out.z2;
      c.face = clamp(0.5 + (0.5 * out.z1) / faceRange, 0, 1);

      const txW = c.tx * csS - c.tz * snS;
      const tzW = c.tx * snS + c.tz * csS;
      rotateVector(cam, txW, c.ty, tzW, vec);
      let ax = vec.x;
      const ay = -vec.y;
      const adv = Math.hypot(ax, ay);
      if (adv < 0.55) ax += (ax < 0 ? -1 : 1) * (0.55 - adv);
      c.ax = ax; c.ay = ay;

      const uxW = c.ux * csS - c.uz * snS;
      const uzW = c.ux * snS + c.uz * csS;
      rotateVector(cam, uxW, c.uy, uzW, vec);
      c.bx = -vec.x; c.by = vec.y;

      const nxW = c.nx * csS - c.nz * snS;
      const nzW = c.nx * snS + c.nz * csS;
      rotateVector(cam, nxW, c.ny, nzW, vec);
      const lambert = vec.x * LIGHT_DIR[0] + vec.y * LIGHT_DIR[1] + vec.z * LIGHT_DIR[2];
      c.lit = lambert > 0 ? lambert : 0;

      const det = Math.abs(c.ax * c.by - c.ay * c.bx);
      c.edge = 0.35 + 0.65 * smoothstep(0.03, 0.3, det);
      lighting.shade(c, time, c.face, age, fade, motion);
      c.px = fontWorld * cam.scale * out.s * (0.86 + 0.28 * c.face) * c.sizeBoost * c.taper;
    }

    this.c2dOrder.sort((a, b) => a.depth - b.depth);
    const lutF = lighting.colorLUT;
    const lutB = lighting.barkLUT;
    const lutMax = lighting.lutMax;
    const baseFontPx = 24;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${baseFontPx}px monospace`;

    for (let i = 0; i < this.c2dOrder.length; i++) {
      const c = this.c2dOrder[i];
      if (!c.visible || c.alpha < 0.01) continue;
      const k = (c.px / baseFontPx) * dpr;
      let a = c.ax;
      let b = c.ay;
      if (a * c.by - b * c.bx < 0) { a = -a; b = -b; }
      ctx.setTransform(a * k, b * k, c.bx * k, c.by * k, c.sx * dpr, c.sy * dpr);
      ctx.globalAlpha = c.alpha * c.edge;
      ctx.fillStyle = (c.tint === 1 ? lutB : lutF)[(c.colorT * lutMax) | 0];
      ctx.fillText(c.glyph, 0, 0);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    if (this.vignette) ctx.drawImage(this.vignette, 0, 0, width, height);
  }
}
