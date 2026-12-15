/**
 * Entry point: owns the greeting card intro, clock, render loop, resize handling,
 * interactive picking & camera controls, reduced-motion support, and governor.
 */
import { CONFIG, buildTimeline } from './config.js';
import {
  createTree, characterCountFor, formatGreetingText,
  pickItem, hopGift, grabGift, dragGiftTo, releaseGift, swingOrnament,
} from './tree.js';
import { Starfield } from './starfield.js';
import { Lighting } from './lighting.js';
import { Renderer } from './renderer.js';
import { clamp } from './math.js';

/* --------------------------- configuration ---------------------------- */

const config = JSON.parse(JSON.stringify(CONFIG));

const queryText = new URLSearchParams(window.location.search).get('text');
if (queryText && queryText.trim()) config.text = queryText.slice(0, 240);

const timeline = buildTimeline(config.animation);
const ctl = config.controls;

/* ------------------------------ objects ------------------------------- */

const canvas = document.getElementById('scene');
canvas.setAttribute('aria-label', `An animated Christmas tree made entirely of the text: ${config.text}`);
canvas.style.touchAction = 'none';

const cardOverlay = document.getElementById('card-overlay');
const cardForm = document.getElementById('greeting-card');
const nameInput = document.getElementById('input-name');
const surnameInput = document.getElementById('input-surname');
const cardPreview = document.getElementById('card-preview');

const starfield = new Starfield(config);
const lighting = new Lighting(config, timeline);
const renderer = new Renderer(canvas, config, lighting, starfield);

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

const state = {
  started: false,  // true once the user submits the Christmas greeting card
  time: 0,         // tree/ribbon simulation clock (starts at 0 when card closes)
  starTime: 0,     // ambient starfield clock (twinkles calmly behind the card)
  rotation: 0,
  reduced: reducedMotionQuery.matches,
  parX: 0,
  parY: 0,
  targetX: 0,
  targetY: 0,
  hoverX: 0,
  hoverY: 0,
  hoverTargetX: 0,
  hoverTargetY: 0,
  hoverAmt: 0,
  hoverActive: 0,
  tilt: 0,
  zoom: 1,
  zoomTarget: 1,
  vel: 0,
  autoK: 1,
  sinceInput: 99,
};

const FROZEN_TIME = timeline.livingStart + 3;
const REST_ROTATION = 0.55;

let tree = null;
let quality = 2;
let rafId = 0;
let lastFrame = 0;
let slowFrames = 0;
let resizePending = false;
let renderPending = false;

/* ------------------------------ card flow ----------------------------- */

function updateCardPreview() {
  if (!cardPreview) return;
  const msg = formatGreetingText(nameInput?.value, surnameInput?.value);
  cardPreview.textContent = `"${msg}"`;
}

if (nameInput && surnameInput) {
  nameInput.addEventListener('input', updateCardPreview);
  surnameInput.addEventListener('input', updateCardPreview);
  updateCardPreview();
}

function beginExperience() {
  if (state.started) return;
  const custom = formatGreetingText(nameInput?.value, surnameInput?.value);
  if ((nameInput?.value || '').trim() || (surnameInput?.value || '').trim()) {
    config.text = custom;
  } else if (!queryText || !queryText.trim()) {
    config.text = 'merry christmas!';
  }

  canvas.setAttribute('aria-label', `An animated Christmas tree made entirely of the text: ${config.text}`);
  state.started = true;
  state.time = 0;
  state.rotation = 0;
  state.sinceInput = 99;

  // Rebuild tree & glyph atlas for the entered name before starting the ribbon
  tree = null;
  layout();

  if (document.fonts && document.fonts.load) {
    document.fonts.load('600 24px "JetBrains Mono"', config.text).then(() => {
      renderer.refreshAtlas();
    }).catch(() => {});
  }

  if (cardOverlay) {
    cardOverlay.classList.add('is-hidden');
    cardOverlay.setAttribute('aria-hidden', 'true');
    const hideCard = () => { cardOverlay.style.display = 'none'; };
    cardOverlay.addEventListener('transitionend', hideCard, { once: true });
    setTimeout(hideCard, 720);
  }
  setTimeout(onResize, 320);

  if (typeof window.va === 'function') {
    window.va('event', { name: 'TreeLit' });
  }

  if (state.reduced) {
    stopLoop();
    renderStill();
  }
}

if (cardForm) {
  cardForm.addEventListener('submit', (event) => {
    event.preventDefault();
    beginExperience();
  });
}

/* ------------------------------ layout -------------------------------- */

function layout() {
  const width = canvas.clientWidth || window.innerWidth;
  const height = canvas.clientHeight || window.innerHeight;

  const count = characterCountFor(config, width, height);
  if (!tree || tree.requestedCount !== count) {
    tree = createTree(config, timeline, count);
    renderer.setTree(tree);
    drag = null;
    hovered = null;
  }

  starfield.resize(width, height);
  renderer.resize(width, height, window.devicePixelRatio);
}

function onResize() {
  if (resizePending) return;
  resizePending = true;
  requestAnimationFrame(() => {
    resizePending = false;
    layout();
    if (state.reduced) renderStill();
  });
}

/* ----------------------------- render loop ---------------------------- */

function frame(now) {
  rafId = requestAnimationFrame(frame);

  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;

  state.starTime += dt;

  if (state.started) {
    state.time += dt;
    state.sinceInput += dt;

    const draggingOrbit = drag && drag.kind === 'orbit';
    if (!draggingOrbit) {
      const target = state.sinceInput > ctl.idleResume ? 1 : 0;
      state.autoK += (target - state.autoK) * (1 - Math.exp(-dt * 2.5));
      const spin = config.tree.rotationSpeed + 0.45 * Math.exp(-state.time / 2.8);
      state.rotation += dt * (state.vel + spin * state.autoK);
      state.vel *= Math.exp(-ctl.inertia * dt);
      if (Math.abs(state.vel) < 0.0005) state.vel = 0;
    }
  }

  state.zoom += (state.zoomTarget - state.zoom) * (1 - Math.exp(-dt * 10));

  const follow = 1 - Math.exp(-dt * 2.5);
  state.parX += (state.targetX - state.parX) * follow;
  state.parY += (state.targetY - state.parY) * follow;

  const hoverFollow = 1 - Math.exp(-dt * 18);
  state.hoverX += (state.hoverTargetX - state.hoverX) * hoverFollow;
  state.hoverY += (state.hoverTargetY - state.hoverY) * hoverFollow;
  const targetAmt = (!state.started || drag) ? 0 : state.hoverActive;
  state.hoverAmt += (targetAmt - state.hoverAmt) * (1 - Math.exp(-dt * 9));

  renderer.render(state, dt);
  if (state.started) governPerformance(dt);
}

/** Steps quality down if frames stay slow; never steps back up (avoids oscillation). */
function governPerformance(dt) {
  if (state.time < 2.2) return;
  slowFrames = dt > 1 / 40 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
  if (slowFrames > 90 && quality > 0) {
    quality -= 1;
    slowFrames = 0;
    renderer.setQuality(quality);
    layout();
  }
}

function startLoop() {
  if (rafId) return;
  lastFrame = performance.now();
  rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

/** Reduced motion: draw the completed tree once (and again only on resize). */
function renderStill() {
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => {
    renderPending = false;
    state.time = state.started ? FROZEN_TIME : 0;
    state.starTime = 3;
    state.rotation = REST_ROTATION;
    state.tilt = 0;
    state.zoom = state.zoomTarget = 1;
    state.parX = state.parY = state.targetX = state.targetY = 0;
    renderer.render(state, 1 / 60);
  });
}

function applyMotionPreference() {
  state.reduced = reducedMotionQuery.matches;
  if (state.reduced) {
    stopLoop();
    renderStill();
  } else {
    if (state.started) {
      state.time = 0;
      state.rotation = 0;
    }
    startLoop();
  }
}

/* ------------------------------ input --------------------------------- */

const pointers = new Map();
let drag = null;
let hovered = null;
let pinchStart = null;

function localPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function screenToPlane(px, py, y0) {
  const cam = renderer.camera;
  const f = cam.focal;
  const m = (cam.cy - py) / cam.scale;
  const denom = (m / f) * cam.cosX - cam.sinX;
  if (Math.abs(denom) < 1e-5) return null;
  const z1 = (cam.yMid + m - (m / f) * y0 * cam.sinX - y0 * cam.cosX) / denom;
  const z2 = y0 * cam.sinX + z1 * cam.cosX;
  const s = f / (f - z2);
  const x1 = (px - cam.cx) / (s * cam.scale);
  return {
    x: x1 * cam.cosY - z1 * cam.sinY,
    z: x1 * cam.sinY + z1 * cam.cosY,
  };
}

function setHover(item) {
  if (item === hovered) return;
  if (hovered) hovered.hoverTarget = 0;
  hovered = item;
  if (hovered) hovered.hoverTarget = 1;
  canvas.style.cursor = hovered ? 'pointer' : 'grab';
}

canvas.style.cursor = 'grab';

canvas.addEventListener('pointerdown', (event) => {
  if (!state.started || state.reduced || !tree) return;
  canvas.setPointerCapture(event.pointerId);
  if (event.pointerType !== 'mouse') state.hoverActive = 0;
  const p = localPoint(event);
  pointers.set(event.pointerId, p);
  state.sinceInput = 0;

  if (pointers.size === 2) {
    if (drag && drag.kind === 'gift') releaseGift(drag.gift);
    drag = null;
    const [a, b] = [...pointers.values()];
    pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: state.zoomTarget };
    return;
  }

  const item = pickItem(tree, p.x, p.y);
  if (item && item.kind === 3) {
    const root = grabGift(item);
    const floor = screenToPlane(p.x, p.y, root.floorY);
    drag = {
      kind: 'gift',
      id: event.pointerId,
      gift: item,
      moved: false,
      startX: p.x,
      startY: p.y,
      offX: floor ? root.x - floor.x : 0,
      offZ: floor ? root.z - floor.z : 0,
    };
    state.vel = 0;
    canvas.style.cursor = 'grabbing';
  } else {
    if (item && item.kind === 2) swingOrnament(item, (p.x < item.hx ? 1 : -1) * 7);
    drag = { kind: 'orbit', id: event.pointerId, lastX: p.x, lastY: p.y, lastT: performance.now() };
    state.vel = 0;
    canvas.style.cursor = 'grabbing';
  }
});

canvas.addEventListener('pointermove', (event) => {
  if (!state.started || state.reduced || !tree) return;
  const p = localPoint(event);
  if (pointers.has(event.pointerId)) pointers.set(event.pointerId, p);

  if (pinchStart && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    state.zoomTarget = clamp(pinchStart.zoom * (dist / pinchStart.dist), ctl.minZoom, ctl.maxZoom);
    state.sinceInput = 0;
    return;
  }

  if (drag && drag.id === event.pointerId) {
    state.sinceInput = 0;
    if (drag.kind === 'gift') {
      if (Math.hypot(p.x - drag.startX, p.y - drag.startY) > 5) drag.moved = true;
      if (drag.moved) {
        const root = grabGift(drag.gift);
        const floor = screenToPlane(p.x, p.y, root.floorY);
        if (floor) dragGiftTo(tree, drag.gift, floor.x + drag.offX, floor.z + drag.offZ);
      }
    } else {
      const now = performance.now();
      const dx = p.x - drag.lastX;
      const dy = p.y - drag.lastY;
      const dtSec = Math.max((now - drag.lastT) / 1000, 1 / 120);
      state.rotation += dx * ctl.dragSpeed;
      state.tilt = clamp(state.tilt + dy * ctl.tiltSpeed, -0.22, 0.48);
      state.vel += ((dx * ctl.dragSpeed) / dtSec - state.vel) * 0.4;
      drag.lastX = p.x;
      drag.lastY = p.y;
      drag.lastT = now;
    }
    return;
  }

  if (event.pointerType === 'mouse') {
    setHover(pickItem(tree, p.x, p.y));
    state.targetX = (event.clientX / window.innerWidth) * 2 - 1;
    state.targetY = (event.clientY / window.innerHeight) * 2 - 1;
    state.hoverTargetX = p.x;
    state.hoverTargetY = p.y;
    if (!state.hoverActive) {
      state.hoverX = p.x;
      state.hoverY = p.y;
    }
    state.hoverActive = 1;
  }
});

function endPointer(event) {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (!drag && pointers.size === 1) {
    const [remId, remP] = [...pointers.entries()][0];
    drag = { kind: 'orbit', id: remId, lastX: remP.x, lastY: remP.y, lastT: performance.now() };
    state.vel = 0;
    return;
  }
  if (!drag || drag.id !== event.pointerId) return;

  if (drag.kind === 'gift') {
    releaseGift(drag.gift);
    if (!drag.moved) hopGift(drag.gift);
  } else if (performance.now() - drag.lastT > 90) {
    state.vel = 0;
  }
  drag = null;
  state.sinceInput = 0;
  canvas.style.cursor = hovered ? 'pointer' : 'grab';
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', (event) => {
  if (event.pointerType === 'mouse') {
    state.hoverActive = 0;
    if (!drag) setHover(null);
  }
});

canvas.addEventListener('wheel', (event) => {
  if (!state.started || state.reduced) return;
  event.preventDefault();
  state.zoomTarget = clamp(state.zoomTarget * Math.exp(-event.deltaY * 0.0015), ctl.minZoom, ctl.maxZoom);
  state.sinceInput = 0;
}, { passive: false });

canvas.addEventListener('dblclick', () => {
  if (!state.started) return;
  state.zoomTarget = 1;
  state.tilt = 0;
  state.sinceInput = 0;
});

window.addEventListener('keydown', (event) => {
  if (!state.started || state.reduced) return;
  const step = 0.1;
  switch (event.key) {
    case 'ArrowLeft': state.vel -= 1.2; break;
    case 'ArrowRight': state.vel += 1.2; break;
    case 'ArrowUp': state.tilt = clamp(state.tilt - step, -0.22, 0.48); break;
    case 'ArrowDown': state.tilt = clamp(state.tilt + step, -0.22, 0.48); break;
    case '+': case '=': state.zoomTarget = clamp(state.zoomTarget * 1.12, ctl.minZoom, ctl.maxZoom); break;
    case '-': case '_': state.zoomTarget = clamp(state.zoomTarget / 1.12, ctl.minZoom, ctl.maxZoom); break;
    case '0': state.zoomTarget = 1; state.tilt = 0; break;
    default: return;
  }
  state.sinceInput = 0;
  event.preventDefault();
});

window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopLoop();
  } else if (state.reduced) {
    renderStill();
  } else {
    startLoop();
  }
});

if (reducedMotionQuery.addEventListener) {
  reducedMotionQuery.addEventListener('change', applyMotionPreference);
} else if (reducedMotionQuery.addListener) {
  reducedMotionQuery.addListener(applyMotionPreference);
}

/* -------------------------------- boot -------------------------------- */

function boot() {
  layout();
  if (state.reduced) {
    renderStill();
  } else {
    startLoop();
  }

  if (document.fonts && document.fonts.load) {
    document.fonts.load('600 24px "JetBrains Mono"', config.text).then(() => {
      renderer.refreshAtlas();
      if (state.reduced) renderStill();
    }).catch(() => {});
  }
}

boot();
