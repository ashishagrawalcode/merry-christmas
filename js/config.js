/**
 * THE EMERALD CHRISTMAS — configuration
 * ---------------------------------------------------------------------------
 * Every tunable value lives here. Geometry, animation timing, lighting,
 * decorations, controls and performance limits are all read from this one object.
 *
 * To change the message, edit `text` below.
 * You can also test a message without editing any file by adding it to the URL:
 *   index.html?text=Happy%20Holidays
 */
export const CONFIG = {
  // ▼▼▼ REPLACE THE MESSAGE HERE ▼▼▼
  text: "merry christmas!",
  // ▲▲▲ Words, names, sentences, punctuation and Unicode are all supported. ▲▲▲

  tree: {
    height: 690,          // tall, grand alpine fir silhouette
    baseRadius: 218,      // reach of the lowest skirt
    characterCount: 2950, // rich, dense emerald pine canopy + clear outer words
    rotationSpeed: 0.12,  // gentle rotation for effortless reading
    fontSize: 15.8,       // larger, sharper glyph size
    tilt: 0.24,           // default camera elevation in radians
    viewportFill: 0.81,   // taller presence on screen
    cameraDistance: 1220, // perspective focal distance

    foliageStart: 0.13,   // height (0..1) of the lowest skirt's tips
    foliageEnd: 0.964,    // spire tapers cleanly right below the apex star
    trunkRadius: 11,      // trunk radius in world units
    branchDroop: 1.06,    // natural pine bough sag
    tiers: 14,            // number of stacked pine bough skirts
    tierDepth: 0.09,      // subtle organic variation of each skirt's radius
    boughs: 1.05,         // pointed bough tips around each skirt
  },

  // Slower, poetic pacing:
  // A light, graceful ribbon of scrambled letters enters from the left edge,
  // spirals slowly up to weave the tree, and drifts off the right edge.
  animation: {
    awakeningDuration: 0.25, // calm opening as stars awaken
    growthDuration: 4.3,     // unhurried spiral climb from base to crown
    apexDuration: 0.85,      // apex star ignites smoothly
    lightsDuration: 1.9,     // fairy lights chase up the tree
    ornamentDuration: 1.5,   // glossy baubles & star ornaments appear
    giftDuration: 1.3,       // 3D lidded gifts drop in under the tree
    emberStart: 3.4,         // fiery embers slowly ignite one by one
    emberIgniteSpan: 4.2,    // gradual slow ignition window
    branchGrowDuration: 0.45,
    flightDuration: 0.85,    // smooth unfurl from the passing ribbon onto each bough
  },

  stars: {
    density: 1.25,
    twinkleSpeed: 0.72,
  },

  lighting: {
    ambient: 0.21,        // clearer base visibility for text legibility
    glowIntensity: 1.0,   // vibrant travelling waves and halos
    apexVisibility: 1,
    fairyLights: 1.0,
    embers: 1.0,
  },

  decorations: {
    lights: 175,
    baubles: 64,
    stars: 22,
    gifts: 10,
    embers: 110,
    ribbonGlyphs: 88,     // light, airy, readable flowing ribbon
  },

  colors: {
    background: "#020604",
    forest: "#051B11",
    darkEmerald: "#087F46",
    emerald: "#00E676",
    mint: "#A4FFD0",
    starlight: "#E8FFF2",
    topStar: "#FFF0B0",
    bark: ["#150904", "#32180b", "#542c16"], // deep dark brown wood
    lights: ["#FFE3A3", "#FFC857", "#A4FFD0", "#72D6FF", "#FF7A94"],
    ornaments: ["#E63946", "#F4B942", "#3FA7FF", "#B388FF", "#FF7597", "#2EE6C5", "#FF9A4D"],
    embers: ["#FF6B2B", "#FF9F38", "#FFD166", "#FFE9A3"],
    gifts: [
      ["#B01E28", "#F7DA8C"],
      ["#1B56AD", "#EAF2FF"],
      ["#6B3594", "#F4C257"],
      ["#0D8755", "#F7E7B4"],
      ["#D98C2B", "#9E1B28"],
      ["#1D332B", "#A4FFD0"],
      ["#1289A0", "#F5FAFF"],
      ["#B83566", "#FFE8A8"],
    ],
  },

  interaction: {
    parallax: 0.65,
  },

  controls: {
    dragSpeed: 0.007,
    tiltSpeed: 0.004,
    inertia: 2.4,
    idleResume: 2.0,
    minZoom: 0.65,
    maxZoom: 2.3,
  },

  performance: {
    maxDpr: 1.5,
    minCharacters: 1500,
    maxCharacters: 3800,
    compactFactor: 0.58,
  },
};

export function buildTimeline(animation) {
  const growthStart = animation.awakeningDuration;
  const apexStart = growthStart + animation.growthDuration;
  const lightsStart = growthStart + animation.growthDuration * 0.56;
  const ornamentStart = growthStart + animation.growthDuration * 0.68;
  const giftStart = growthStart + animation.growthDuration * 0.46;
  const livingStart = Math.max(
    lightsStart + animation.lightsDuration + 0.4,
    ornamentStart + animation.ornamentDuration + 0.35,
    giftStart + animation.giftDuration + 0.4,
    apexStart + animation.apexDuration + 0.3,
  );
  return { ...animation, growthStart, apexStart, lightsStart, ornamentStart, giftStart, livingStart };
}
