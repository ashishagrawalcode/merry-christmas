/**
 * Shared Glyph Texture Atlas.
 * Rasterizes every unique non-space grapheme from the tree's message ONCE onto a
 * single power-of-two canvas with generous mipmap padding. WebGL2 uploads it once
 * with trilinear mipmapping; Canvas 2D fallback can slice cells directly from it.
 */

export const FONT_STACK =
  '"JetBrains Mono", "Fira Code", "SF Mono", ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", "Noto Sans Mono", monospace';

const EMOJI_RE = /\p{Extended_Pictographic}/u;

export class GlyphAtlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.size = 512;
    this.cellSize = 128;
    this.cols = 4;
    this.uvPad = 0.08;     // inner UV margin inside each cell
    this.quadScale = 1.42; // world-quad multiplier so glyph em-height matches fontSize
    this.entries = new Map(); // glyph -> { u0, v0, u1, v1, sx, sy, sw, sh, isColor }
    this.signature = '';
  }

  /**
   * Rebuilds the atlas only when the set of unique glyphs changes.
   * Returns true if the texture was regenerated.
   */
  build(glyphs) {
    const unique = [];
    const seen = new Set();
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i];
      if (g === ' ' || seen.has(g)) continue;
      seen.add(g);
      unique.push(g);
    }
    if (unique.length === 0) unique.push('*');

    const sig = unique.join('\0');
    if (sig === this.signature) return false;
    this.signature = sig;

    const count = unique.length;
    // Choose atlas dimensions and cell size cleanly up to 2048x2048.
    let size = 512;
    let cellSize = 128;
    if (count > 16) size = 1024;
    if (count > 64) cellSize = 96;
    if (count > 100) cellSize = 64;
    if (count > 256) size = 2048;

    const cols = Math.floor(size / cellSize);
    const maxSlots = cols * cols;
    const renderCount = Math.min(count, maxSlots);

    this.size = size;
    this.cellSize = cellSize;
    this.cols = cols;
    this.canvas.width = size;
    this.canvas.height = size;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, size, size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const baseFontPx = cellSize * 0.58;
    const maxWidth = cellSize * 0.78;
    const pad = this.uvPad;
    // visual em-height / sampled-box height
    this.quadScale = (1 - 2 * pad) / 0.58;

    this.entries.clear();

    for (let i = 0; i < renderCount; i++) {
      const g = unique[i];
      const col = i % cols;
      const row = (i / cols) | 0;
      const sx = col * cellSize;
      const sy = row * cellSize;
      const cx = sx + cellSize * 0.5;
      const cy = sy + cellSize * 0.5;

      ctx.font = `600 ${baseFontPx}px ${FONT_STACK}`;
      const measured = ctx.measureText(g).width;
      const fitPx = measured > maxWidth ? baseFontPx * (maxWidth / measured) : baseFontPx;
      if (fitPx !== baseFontPx) {
        ctx.font = `600 ${fitPx.toFixed(1)}px ${FONT_STACK}`;
      }

      const isColor = EMOJI_RE.test(g) ? 1 : 0;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(g, cx, cy + fitPx * 0.03);

      const u0 = (sx + cellSize * pad) / size;
      const v0 = (sy + cellSize * pad) / size;
      const u1 = (sx + cellSize * (1 - pad)) / size;
      const v1 = (sy + cellSize * (1 - pad)) / size;

      this.entries.set(g, {
        u0, v0, u1, v1,
        sx: sx + cellSize * pad,
        sy: sy + cellSize * pad,
        sw: cellSize * (1 - 2 * pad),
        sh: cellSize * (1 - 2 * pad),
        isColor,
      });
    }

    return true;
  }

  get(glyph) {
    return this.entries.get(glyph) || this.entries.values().next().value;
  }
}
