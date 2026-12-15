/**
 * Calm, layered background starfield with per-star depth, size, brightness,
 * twinkle frequency and phase. Brightest foreground stars carry a gentle glint.
 */
import { TAU, clamp, smoothstep, mulberry32, hexToRgb } from './math.js';

const STAR_COLORS = ['#A4FFD0', '#E8FFF2', '#00E676', '#FFF3D1'];
const STAR_RGB = STAR_COLORS.map((hex) => hexToRgb(hex).map((v) => v / 255));

export class Starfield {
  constructor(config) {
    this.config = config.stars;
    this.stars = [];
    this.count = -1;
    this.version = 0;
  }

  /** Re-seeds the field when the viewport changes enough to need more or fewer stars. */
  resize(width, height) {
    const density = this.config.density;
    const target = Math.round(clamp(85 * density * ((width * height) / 1e6), 55 * density, 195 * density));
    if (target === this.count) return false;
    this.count = target;
    this.version++;

    const rng = mulberry32(777);
    this.stars.length = 0;
    for (let i = 0; i < target; i++) {
      const depth = rng(); // 0 = far, 1 = near
      const colorRoll = rng();
      const colorIdx = colorRoll < 0.50 ? 0 : colorRoll < 0.80 ? 1 : colorRoll < 0.92 ? 2 : 3;
      this.stars.push({
        x: rng(),
        y: rng(),
        depth,
        radius: 0.45 + depth * depth * 1.15,
        brightness: 0.18 + 0.58 * depth * (0.5 + 0.5 * rng()),
        frequency: 0.25 + rng() * 0.75,
        phase: rng() * TAU,
        phase2: rng() * TAU,
        delay: 0.15 + rng() * 2.0,
        color: STAR_COLORS[colorIdx],
        rgb: STAR_RGB[colorIdx],
      });
    }
    return true;
  }

  /** Fallback Canvas 2D draw (used only if WebGL2 is unavailable). */
  draw(ctx, time, width, height, parallaxX, parallaxY) {
    const stars = this.stars;
    const speed = this.config.twinkleSpeed;

    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const alpha = this.alphaOf(s, time, speed);
      if (alpha < 0.01) continue;
      const x = s.x * width + parallaxX * s.depth * 10;
      const y = s.y * height + parallaxY * s.depth * 7;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(x, y, s.radius, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  alphaOf(star, time, speed) {
    const fadeIn = smoothstep(star.delay, star.delay + 1.5, time);
    if (fadeIn <= 0) return 0;
    const a = time * star.frequency * speed;
    const twinkle = 0.5 + 0.5 * (0.72 * Math.sin(a + star.phase) + 0.28 * Math.sin(a * 2.31 + star.phase2));
    return star.brightness * fadeIn * (0.45 + 0.55 * twinkle);
  }
}
