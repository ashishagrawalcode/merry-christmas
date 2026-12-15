# The Emerald Christmas

A fullscreen, real-time 3D Christmas tree made **only from your message**. An unbroken ribbon of characters sweeps in from the left, spirals upward to weave the 3D pine boughs and bark trunk, and glides off the right edge — followed by a golden apex star, twinkling fairy light pinpoints, 3D glass baubles, lidded gifts, and slowly kindling fiery embers. Rendered via instanced **WebGL2** with a shared mipmapped glyph texture atlas and low-resolution GPU bloom (with an automatic Canvas 2D fallback) — zero libraries, zero images, zero build step.

Default message: `merry christmas!`

## Run it locally

The code uses ES modules, so serve the folder over HTTP:

**VS Code Live Server**
1. Install the *Live Server* extension.
2. Open this folder in VS Code, right-click `index.html`, choose **Open with Live Server**.

**Or any simple server**
```bash
python -m http.server 8000     # then open http://localhost:8000
# or
npx serve .
```

## Change the message

Open `js/config.js` and edit `text`:

```js
// ▼▼▼ REPLACE THE MESSAGE HERE ▼▼▼
text: "merry christmas!",
```

Single words, names, sentences, punctuation and Unicode (accents, emoji, other scripts) all work.
You can also override the message via URL query parameter without editing any file:
`index.html?text=Happy%20Holidays`

## Controls

- **Drag background**: orbit around the tree and adjust vertical camera tilt (with smooth inertia)
- **Mouse wheel / pinch**: zoom in and out
- **Double-click / `0`**: reset tilt and zoom
- **Click a gift**: makes it hop and wobble
- **Drag a gift**: slide it across the floor under the tree
- **Click an ornament**: swings it on its hook
- **Arrow keys / `+` `-`**: orbit, tilt and zoom from the keyboard

## Architecture

- `js/atlas.js`: builds a shared mipmapped glyph texture atlas once from the unique graphemes in `text`.
- `js/tree.js`: generates the 3D sculpted fir tiers, slender spire, trunk, synchronized ribbon flow, fiery embers, fairy lights, baubles, star ornaments, and lidded 3D gifts.
- `js/math.js`: easing, seeded PRNG, 3D camera projection, and O(N) zero-allocation depth bucket sorting.
- `js/lighting.js`: depth separation, key lighting, travelling helical illumination waves, and bulb twinkle updates.
- `js/starfield.js`: slow, multi-depth twinkling background starfield with cross-diffraction glints.
- `js/renderer.js`: WebGL2 instanced rendering pipeline with 1/4-res + 1/8-res separable Gaussian bloom and radial vignette (plus a Canvas 2D fallback).
- `js/main.js`: instant zero-blocking startup, delta-time loop, interactive picking, orbit/tilt/zoom/parallax input, `prefers-reduced-motion` support, tab-visibility suspension, and adaptive performance governor.
