/**
 * Lighting model.
 * Combines 3D depth separation, a fixed upper-left key light, bough self-shadowing,
 * individual travelling helical illumination waves, birth glow during spiral assembly,
 * and subtle fairy light pinpoints.
 */
import {
  TAU, clamp, lerp, smoothstep, buildGradientLUT,
} from './math.js';

const LUT_SIZE = 128;

export class Lighting {
  constructor(config, timeline) {
    this.config = config.lighting;
    this.timeline = timeline;

    const c = config.colors;
    this.colorLUT = buildGradientLUT(
      [[0, c.forest], [0.28, c.darkEmerald], [0.7, c.emerald], [0.9, c.mint], [1, c.starlight]],
      LUT_SIZE,
    );
    this.barkLUT = buildGradientLUT([[0, c.bark[0]], [0.55, c.bark[1]], [1, c.bark[2]]], LUT_SIZE);
    this.lutMax = LUT_SIZE - 1;

    this.bulbs = [];
    this.bulbLevels = new Float32Array(256); // uploaded to GPU as a uniform array

    // Per-frame globals
    this.apexLevel = 0;
    this.hazeLevel = 0;
    this.baseGlow = 0;
    this.sparkEnv = 0;
    this.waveEnv = 0;
  }

  setBulbs(bulbs) {
    this.bulbs = bulbs;
    if (bulbs.length > this.bulbLevels.length) {
      this.bulbLevels = new Float32Array(bulbs.length);
    }
    this.bulbLevels.fill(0);
  }

  /** Computes values shared across the tree and updates every bulb's twinkle level. */
  update(time, motion) {
    const T = this.timeline;
    const L = this.config;

    const apexRamp = smoothstep(T.apexStart, T.apexStart + T.apexDuration, time);
    const breathing = motion * (0.12 * Math.sin(time * 1.4) + 0.05 * Math.sin(time * 2.6 + 1.1));
    this.apexLevel = L.apexVisibility * apexRamp * (1 + breathing);

    const grow = smoothstep(T.growthStart, T.apexStart, time);
    this.baseGlow = smoothstep(T.growthStart, T.growthStart + 1.5, time) * (0.45 + 0.55 * grow);
    this.hazeLevel = grow * (1 + motion * 0.08 * Math.sin(time * 0.65)) * (1 + 0.22 * apexRamp);

    this.sparkEnv = smoothstep(T.lightsStart, T.lightsStart + 1.8, time);
    this.waveEnv = smoothstep(T.growthStart + 0.8, T.apexStart + 0.6, time);

    const bulbs = this.bulbs;
    const levels = this.bulbLevels;
    for (let i = 0; i < bulbs.length; i++) {
      const b = bulbs[i];
      const age = time - b.tOn;
      if (age <= 0) {
        b.level = 0;
        levels[i] = 0;
        continue;
      }
      const ramp = smoothstep(0, 0.35, age);
      const stutter = age < 0.5
        ? 1 - 0.38 * (1 - age / 0.5) * (0.5 + 0.5 * Math.sin(age * 38 + b.phase * 17))
        : 1;
      const pop = 1 + 1.15 * Math.exp(-age / 0.22);
      const tw1 = 0.5 + 0.5 * Math.sin(time * b.freq + b.phase * TAU);
      const tw2 = 0.5 + 0.5 * Math.sin(time * b.freq2 + b.phase2 * TAU);
      const chase = 0.5 + 0.5 * Math.sin((b.hf ?? 0.5) * 9.0 - time * 1.45);
      const twinkle = 0.38 + 0.44 * (0.58 * tw1 + 0.42 * tw2) + 0.30 * Math.pow(chase, 3);
      const lvl = L.fairyLights * ramp * stutter * pop * lerp(0.82, twinkle, motion);
      b.level = lvl;
      levels[i] = lvl;
    }
  }

  /**
   * Fallback CPU shader for Canvas 2D mode.
   */
  shade(c, time, face, age, fade, motion) {
    const L = this.config;
    const gi = L.glowIntensity;

    const depthLight = 0.58 * Math.pow(face, 1.55) + 0.42 * c.lit;
    let base = L.ambient + 0.28 * depthLight;
    if (c.tint === 0) base *= 0.66 + 0.34 * smoothstep(0.06, 0.62, c.bt);
    base *= c.tone;

    // Travelling helical illumination waves
    let wave = 0;
    if (c.tint === 0 && this.waveEnv > 0) {
      const s1 = Math.max(0, Math.sin(c.u * 12.0 - time * 1.45 * motion + c.angle * 2.0));
      const s2 = Math.max(0, Math.sin(c.u * 6.5 - time * 0.72 * motion - c.angle + 2.1));
      wave = (Math.pow(s1, 9) * 0.42 + Math.pow(s2, 6) * 0.22) * this.waveEnv * gi * (0.35 + 0.65 * face);
    }

    const near = c.lightIdx >= 0 ? this.bulbs[c.lightIdx].level * c.lightW : 0;
    const birth = Math.exp(-age / 0.55);

    let sparkle = 0;
    if (c.sparkles && this.sparkEnv > 0) {
      sparkle = Math.pow(0.5 + 0.5 * Math.sin(time * c.sparkFreq + c.phase * TAU), 85) * this.sparkEnv;
    }

    const apexLift = this.apexLevel > 0
      ? Math.min(this.apexLevel, 1.4) * smoothstep(0.8, 1, c.u) * 0.26
      : 0;

    const specular = 0.06 * Math.pow(c.lit, 7);
    c.colorT = clamp(base + specular + wave + gi * 0.36 * near + 0.34 * sparkle + 0.45 * birth + apexLift, 0, 1);

    const depthAlpha = 0.16 + 0.84 * Math.pow(face, 1.35);
    c.alpha = Math.min(1, depthAlpha * fade + (0.28 * wave + 0.22 * near * gi + 0.22 * sparkle + 0.32 * birth) * fade);
    c.sizeBoost = 1 + 0.05 * wave + 0.04 * near * gi + 0.1 * birth;
  }
}
