# The Emerald Christmas

A fullscreen, real-time 3D WebGL2 Christmas tree experience woven **exclusively from your personalised greeting**. On every load, a festive holiday wishing card invites you to sign your **First Name** and **Surname**, then unfolds and vanishes as an unbroken ribbon of scrambled letters sweeps in from the left, weaves the 3D evergreen canopy and dark-bark wooden trunk & branches, and drifts off the right edge.

---

## Features

- **Festive Wishing Card Intro**: Warm cream-and-crimson printed card aesthetic with SVG holly & pine garlands, a bauble crest, wax-seal live preview (`"merry christmas by {name} {surname}"`), and smooth unfold transition into the 3D scene.
- **Uniform Dual-Phrase Typography**: Alternates `"merry christmas"` and `"by {name} {surname}"` evenly across outer contour-following word rings with arc-length parameterization so words never cut off at the 360° seam.
- **Instanced WebGL2 Pipeline (with Canvas 2D Fallback)**:
  - Shared mipmapped glyph texture atlas (`js/atlas.js`) generated once from unique graphemes (supports Unicode & emoji).
  - O(N) zero-allocation depth bucket sorting (`js/math.js`) splitting back foliage, solid depth-tested 3D wooden trunk & branches, and front foliage.
  - 1/4 + 1/8 resolution separable Gaussian GPU bloom (`RGBA8` FBOs) + radial vignette.
- **Rich Animated Lighting & Assets**:
  - Multi-wave travelling helical illumination & frost sparkles across the pine boughs.
  - Interactive GPU hover ripple & mint-starlight swell under the cursor.
  - Slowly kindling fiery golden-amber embers, helical fairy light pinpoints, 3D banded glass baubles, faceted star ornaments, 3D lidded gifts with contact shadows, and a beveled golden apex star.
- **Interactive Controls & Accessibility**:
  - **Drag**: orbit around the tree and adjust vertical camera tilt (with inertia)
  - **Mouse wheel / pinch**: zoom in and out
  - **Hover letters**: magnetic ripple & luminous mint spotlight
  - **Click / drag gifts**: hop, wobble, or slide across the floor
  - **Click ornaments**: swing on their hooks
  - **Double-click / `0`**: reset tilt and zoom
  - **Arrow keys / `+` `-`**: keyboard orbit, tilt, and zoom
  - Respects `prefers-reduced-motion: reduce`, pauses when tab is hidden, and adapts DPR (`1.0–1.5`) automatically.

---

## Run Locally

Because the app uses native ES modules, serve the folder over HTTP (no build step or `npm install` required):

```bash
python -m http.server 8000
# then open http://localhost:8000
```

Or with Node:

```bash
npx serve .
```

You can also override the default text via URL query parameter:
`index.html?text=Happy%20Holidays`

---

## Project Structure

| File | Purpose |
| --- | --- |
| `index.html` | Page shell and festive Christmas wishing card markup |
| `css/style.css` | Fullscreen stage and printed holiday card styling |
| `js/config.js` | Tunable tree geometry, timeline, palettes, controls, and performance caps |
| `js/atlas.js` | Shared power-of-two mipmapped glyph texture atlas |
| `js/tree.js` | Tree tiers, arc-length word garlands, 3D wooden trunk/branches, ribbon, embers, ornaments, and gifts |
| `js/math.js` | Easing, seeded PRNG, 3D projection, and O(N) depth bucket sort |
| `js/lighting.js` | Bulb twinkle/chase updates and atmosphere envelopes |
| `js/starfield.js` | Multi-depth background starfield |
| `js/renderer.js` | WebGL2 instanced renderer, GPU shaders, low-res bloom, and Canvas 2D fallback |
| `js/main.js` | Card lifecycle, clock, input handling, reduced-motion, and adaptive governor |
| `vercel.json` | Static headers and clean URL configuration for Vercel |
| `.github/workflows/pages.yml` | GitHub Actions workflow for GitHub Pages deployment |

---

## Deployment

### Option 1: GitHub Pages
1. Open **Settings → Pages** in your GitHub repository (`ashishagrawalcode/merry-christmas`).
2. Under **Build and deployment**, set **Source** to **GitHub Actions** (uses `.github/workflows/pages.yml`) or **Deploy from a branch** (`main` / `(root)`).
3. Your site will be live at `https://ashishagrawalcode.github.io/merry-christmas/`.

### Option 2: Vercel
```bash
vercel login
vercel --prod
```
Or import `ashishagrawalcode/merry-christmas` directly in the Vercel dashboard (Framework Preset: **Other**, Output Directory: `.`).
