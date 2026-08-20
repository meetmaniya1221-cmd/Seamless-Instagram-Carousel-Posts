/*
 * Template data (pure JSON-style data, no logic).
 *
 * Coordinates are unit-normalized strip space: within a composition unit that
 * spans `span` slides, x is measured in slide-WIDTHS (0..span, overflow =
 * bleed; crossing an integer = cross-slide continuation), y in slide-HEIGHTS.
 * Slots:  f:[x,y,w,h], z (photos 0-99), pr (drop priority; 0 = required),
 *         o: preferred orientation ('p' portrait 't' tall 'l' landscape
 *         's' square 'a' any), role: hero|support|detail.
 * Text:   a:[x,y] anchor, al: l|c|r, size (fraction of slide height),
 *         track (em), color: ink|soft|over, font: caption|display,
 *         role: handle|website|label|page|title.
 * Deco:   rule / frame / arrow.
 */

export const THEMES = {
  paper:    { name: "Paper",    bg: "#F3F0E9", ink: "#33302A", soft: "#8D877B", grain: 0.05 },
  ivory:    { name: "Ivory",    bg: "#F8F7F4", ink: "#2C2C2E", soft: "#94949B", grain: 0.028 },
  sand:     { name: "Sand",     bg: "#EAE0D1", ink: "#3D3529", soft: "#94856F", grain: 0.06 },
  charcoal: { name: "Charcoal", bg: "#1A1918", ink: "#EDEAE3", soft: "#8F8C85", grain: 0.045 },
};
export const OVER = "#F6F3EC"; // caption color when placed over a photo

const capt = (role, x, y, al, extra = {}) => ({
  role, a: [x, y], al, size: 0.0108, track: 0.18, weight: 500, font: "caption", color: "soft", ...extra,
});

export const TEMPLATES = [

  { id: "tide", name: "Tide Editorial",
    tags: { structure: ["Asymmetrical", "Collage"], aesthetic: ["Editorial", "Magazine"], subject: ["Photography", "Fashion"] },
    slideRange: [2, 10], photoMin: 3, themes: ["paper", "ivory", "sand"], mirror: true,
    pattern: { opener: ["trio", "solo"], body: ["solo", "stack", "spread", "trio"], closer: ["stack", "solo"] },
    units: {
      trio: { span: 1,
        slots: [
          { id: "pl", role: "support", f: [-0.06, 0.10, 0.44, 0.66], z: 10, pr: 1, o: "p" },
          { id: "hr", role: "hero",    f: [0.42, 0.06, 0.51, 0.58], z: 11, pr: 0, o: "p" },
          { id: "fl", role: "detail",  f: [0.30, 0.36, 0.30, 0.32], z: 30, pr: 2, o: "p" },
        ],
        text: [capt("website", 0.07, 0.925, "l"), capt("handle", 0.93, 0.925, "r")] },
      solo: { span: 1,
        slots: [
          { id: "h", role: "hero",   f: [0.07, 0.09, 0.86, 0.70], z: 10, pr: 0, o: "a" },
          { id: "i", role: "detail", f: [0.50, 0.14, 0.46, 0.25], z: 30, pr: 2, o: "l" },
        ],
        text: [capt("handle", 0.93, 0.925, "r")] },
      stack: { span: 1,
        slots: [
          { id: "c", role: "hero",    f: [0.28, 0.07, 0.44, 0.76], z: 11, pr: 0, o: "t" },
          { id: "l", role: "support", f: [0.05, 0.28, 0.34, 0.40], z: 20, pr: 1, o: "p" },
          { id: "r", role: "detail",  f: [0.80, 0.60, 0.28, 0.23], z: 12, pr: 2, o: "l" },
        ],
        text: [capt("label", 0.07, 0.925, "l", { color: "ink", content: "PORTRAIT SESSIONS AVAILABLE" }),
               capt("handle", 0.93, 0.925, "r")] },
      spread: { span: 2,
        slots: [
          { id: "a", role: "hero",    f: [-0.05, 0.08, 0.70, 0.74], z: 10, pr: 0, o: "p" },
          { id: "b", role: "hero",    f: [0.72, 0.16, 0.66, 0.44], z: 10, pr: 0, o: "l" },
          { id: "c", role: "detail",  f: [0.10, 0.60, 0.26, 0.20], z: 30, pr: 2, o: "s" },
          { id: "d", role: "support", f: [1.50, 0.34, 0.43, 0.44], z: 10, pr: 1, o: "p" },
        ],
        text: [capt("website", 0.07, 0.925, "l"), capt("handle", 1.93, 0.925, "r"),
               capt("page", 1.07, 0.075, "l", { size: 0.0095, content: "{page} / {total}" })] },
    } },

  { id: "gallery", name: "Gallery White",
    tags: { structure: [], aesthetic: ["Minimal", "Minimalist", "Modern"], subject: ["Portfolio", "Photography"] },
    slideRange: [2, 10], photoMin: 2, themes: ["ivory", "paper", "charcoal"], mirror: true,
    pattern: { opener: ["a"], body: ["b", "c", "a"], closer: ["a"] },
    units: {
      a: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.14, 0.11, 0.72, 0.62], z: 10, pr: 0, o: "a" }],
        text: [capt("page", 0.07, 0.077, "l", { size: 0.0095, content: "{page} — {total}" }),
               capt("handle", 0.93, 0.925, "r")] },
      b: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.22, 0.25, 0.64, 0.58], z: 10, pr: 0, o: "p" }],
        text: [capt("page", 0.07, 0.077, "l", { size: 0.0095, content: "{page} — {total}" })],
        deco: [{ kind: "rule", from: [0.07, 0.25], to: [0.07, 0.40], w: 0.0012 }] },
      c: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.10, 0.30, 0.80, 0.42], z: 10, pr: 0, o: "l" }],
        text: [capt("website", 0.5, 0.845, "c", { size: 0.0095 })] },
    } },

  { id: "bleed", name: "Full Bleed",
    tags: { structure: [], aesthetic: ["Modern"], subject: ["Photography", "Travel"] },
    slideRange: [2, 10], photoMin: 2, themes: ["paper"], mirror: false,
    pattern: { opener: [], body: ["f", "f2"], closer: [] },
    units: {
      f: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0, 0, 1, 1], z: 5, pr: 0, o: "a" }],
        text: [capt("handle", 0.07, 0.925, "l", { color: "over" }),
               capt("page", 0.93, 0.077, "r", { color: "over", size: 0.0095, content: "{page}" })] },
      f2: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0, 0, 1, 1], z: 5, pr: 0, o: "a" }],
        text: [capt("website", 0.93, 0.925, "r", { color: "over" })] },
    } },

  { id: "pano", name: "Seamless Panorama",
    tags: { structure: [], aesthetic: ["Modern"], subject: ["Photography", "Travel"] },
    slideRange: [2, 10], photoMin: 1, photoMax: 1, themes: ["paper"], mirror: false,
    pattern: { opener: [], body: ["all"], closer: [] },
    units: {
      all: { span: "all",
        slots: [{ id: "p", role: "hero", f: [0, 0, 1, 1], z: 5, pr: 0, o: "a" }],
        text: [capt("handle", 0.07, 0.925, "l", { color: "over" })] },
    } },

  { id: "duo", name: "Paper Duo",
    tags: { structure: ["Grid"], aesthetic: ["Editorial", "Minimal"], subject: ["Photography", "Fashion"] },
    slideRange: [2, 10], photoMin: 4, themes: ["paper", "ivory", "sand"], mirror: true,
    pattern: { opener: [], body: ["d1", "d2"], closer: [] },
    units: {
      d1: { span: 1,
        slots: [
          { id: "l", role: "hero",    f: [0.07, 0.09, 0.42, 0.68], z: 10, pr: 0, o: "p" },
          { id: "r", role: "support", f: [0.53, 0.21, 0.40, 0.68], z: 10, pr: 2, o: "p" },
        ],
        text: [capt("website", 0.07, 0.925, "l"), capt("handle", 0.93, 0.925, "r")] },
      d2: { span: 1,
        slots: [
          { id: "l", role: "support", f: [0.07, 0.23, 0.40, 0.62], z: 10, pr: 2, o: "p" },
          { id: "r", role: "hero",    f: [0.51, 0.09, 0.42, 0.62], z: 10, pr: 0, o: "p" },
        ],
        text: [capt("handle", 0.93, 0.925, "r")] },
    } },

  { id: "mag", name: "Magazine Issue",
    tags: { structure: ["Asymmetrical"], aesthetic: ["Magazine", "Editorial", "Luxury"], subject: ["Fashion"] },
    slideRange: [3, 10], photoMin: 3, themes: ["paper", "charcoal"], mirror: true,
    pattern: { opener: ["cover"], body: ["feat", "feat2"], closer: ["end"] },
    units: {
      cover: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0, 0, 1, 1], z: 5, pr: 0, o: "a" }],
        text: [
          { role: "title", a: [0.5, 0.16], al: "c", size: 0.062, track: 0.14, weight: 600, font: "display", color: "over", content: "EDITION" },
          capt("website", 0.5, 0.905, "c", { color: "over" }),
        ] },
      feat: { span: 1,
        slots: [
          { id: "p", role: "hero",   f: [0.07, 0.13, 0.52, 0.62], z: 10, pr: 0, o: "p" },
          { id: "d", role: "detail", f: [0.64, 0.47, 0.29, 0.30], z: 12, pr: 2, o: "s" },
        ],
        text: [
          { role: "title", a: [0.64, 0.155], al: "l", size: 0.040, track: 0.02, weight: 600, font: "display", color: "ink", content: "No. {page}" },
          capt("label", 0.64, 0.23, "l", { size: 0.0095, content: "THE STORY" }),
          capt("handle", 0.93, 0.925, "r"),
        ],
        deco: [{ kind: "rule", from: [0.64, 0.27], to: [0.80, 0.27], w: 0.0012 }] },
      feat2: { span: 1,
        slots: [
          { id: "p", role: "hero",   f: [0.41, 0.13, 0.52, 0.62], z: 10, pr: 0, o: "p" },
          { id: "d", role: "detail", f: [0.07, 0.47, 0.29, 0.30], z: 12, pr: 2, o: "s" },
        ],
        text: [
          { role: "title", a: [0.07, 0.155], al: "l", size: 0.040, track: 0.02, weight: 600, font: "display", color: "ink", content: "No. {page}" },
          capt("website", 0.07, 0.925, "l"),
        ] },
      end: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.30, 0.18, 0.40, 0.50], z: 10, pr: 0, o: "p" }],
        text: [capt("handle", 0.5, 0.78, "c", { color: "ink" })],
        deco: [{ kind: "rule", from: [0.44, 0.735], to: [0.56, 0.735], w: 0.0012 }] },
    } },

  { id: "tilt", name: "Collage Tilt",
    tags: { structure: ["Collage", "Asymmetrical"], aesthetic: ["Modern"], subject: ["Travel", "Photography"] },
    slideRange: [2, 10], photoMin: 4, themes: ["paper", "sand", "ivory"], mirror: true,
    pattern: { opener: [], body: ["p1", "p2"], closer: [] },
    units: {
      p1: { span: 1,
        slots: [
          { id: "a", role: "hero",    f: [0.08, 0.11, 0.58, 0.50], z: 10, pr: 0, o: "l" },
          { id: "b", role: "support", f: [0.46, 0.33, 0.44, 0.42], z: 20, pr: 1, o: "p", rot: 2 },
          { id: "c", role: "detail",  f: [0.14, 0.54, 0.32, 0.28], z: 30, pr: 2, o: "s", rot: -3 },
        ],
        text: [capt("handle", 0.93, 0.925, "r")] },
      p2: { span: 1,
        slots: [
          { id: "a", role: "hero",    f: [0.34, 0.10, 0.58, 0.50], z: 10, pr: 0, o: "l" },
          { id: "b", role: "support", f: [0.10, 0.34, 0.40, 0.42], z: 20, pr: 1, o: "p", rot: -2 },
          { id: "c", role: "detail",  f: [0.54, 0.56, 0.32, 0.26], z: 30, pr: 2, o: "l", rot: 2 },
        ],
        text: [capt("website", 0.07, 0.925, "l")] },
    } },

  { id: "grid", name: "Third Grid",
    tags: { structure: ["Grid"], aesthetic: ["Minimalist", "Minimal", "Modern"], subject: ["Portfolio"] },
    slideRange: [2, 10], photoMin: 4, themes: ["ivory", "paper", "charcoal"], mirror: false,
    pattern: { opener: ["g2"], body: ["g4", "g2"], closer: [] },
    units: {
      g2: { span: 1,
        slots: [
          { id: "a", role: "hero",    f: [0.07, 0.10, 0.41, 0.76], z: 10, pr: 0, o: "p" },
          { id: "b", role: "support", f: [0.52, 0.10, 0.41, 0.76], z: 10, pr: 0, o: "p" },
        ],
        text: [capt("website", 0.07, 0.943, "l"), capt("handle", 0.93, 0.943, "r")] },
      g4: { span: 1,
        slots: [
          { id: "a", role: "hero",    f: [0.07, 0.10, 0.41, 0.37], z: 10, pr: 0, o: "s" },
          { id: "b", role: "support", f: [0.52, 0.10, 0.41, 0.37], z: 10, pr: 0, o: "s" },
          { id: "c", role: "support", f: [0.07, 0.51, 0.41, 0.37], z: 10, pr: 1, o: "s" },
          { id: "d", role: "detail",  f: [0.52, 0.51, 0.41, 0.37], z: 10, pr: 2, o: "s" },
        ],
        text: [capt("handle", 0.93, 0.943, "r")] },
    } },

  { id: "lux", name: "Vellum Frame",
    tags: { structure: [], aesthetic: ["Luxury", "Magazine", "Minimal"], subject: ["Fashion", "Portfolio"] },
    slideRange: [2, 10], photoMin: 2, themes: ["charcoal", "paper"], mirror: false,
    pattern: { opener: [], body: ["l1", "l2"], closer: [] },
    units: {
      l1: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.13, 0.15, 0.74, 0.56], z: 10, pr: 0, o: "l" }],
        text: [
          { role: "page", a: [0.5, 0.085], al: "c", size: 0.020, track: 0.06, weight: 600, font: "display", color: "ink", content: "{page}" },
          capt("handle", 0.5, 0.885, "c", { track: 0.30 }),
        ],
        deco: [{ kind: "frame", f: [0.095, 0.118, 0.81, 0.624], w: 0.0011 }] },
      l2: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.25, 0.12, 0.50, 0.62], z: 10, pr: 0, o: "p" }],
        text: [
          { role: "page", a: [0.5, 0.085], al: "c", size: 0.020, track: 0.06, weight: 600, font: "display", color: "ink", content: "{page}" },
          capt("website", 0.5, 0.885, "c", { track: 0.30 }),
        ],
        deco: [{ kind: "frame", f: [0.215, 0.088, 0.57, 0.684], w: 0.0011 }] },
    } },

  { id: "journal", name: "Travel Journal",
    tags: { structure: ["Grid", "Collage"], aesthetic: ["Editorial"], subject: ["Travel", "Photography"] },
    slideRange: [2, 10], photoMin: 3, themes: ["paper", "sand"], mirror: false,
    pattern: { opener: [], body: ["t1", "t2"], closer: [] },
    units: {
      t1: { span: 1,
        slots: [
          { id: "h", role: "hero",    f: [0.07, 0.08, 0.86, 0.46], z: 10, pr: 0, o: "l" },
          { id: "a", role: "support", f: [0.07, 0.60, 0.41, 0.26], z: 10, pr: 1, o: "l" },
          { id: "b", role: "detail",  f: [0.52, 0.60, 0.41, 0.26], z: 10, pr: 2, o: "l" },
        ],
        text: [capt("website", 0.07, 0.945, "l"), capt("handle", 0.93, 0.945, "r")] },
      t2: { span: 1,
        slots: [
          { id: "a", role: "support", f: [0.07, 0.10, 0.41, 0.26], z: 10, pr: 1, o: "l" },
          { id: "b", role: "detail",  f: [0.52, 0.10, 0.41, 0.26], z: 10, pr: 2, o: "l" },
          { id: "h", role: "hero",    f: [0.07, 0.42, 0.86, 0.46], z: 10, pr: 0, o: "l" },
        ],
        text: [capt("handle", 0.93, 0.945, "r")] },
    } },

  { id: "offset", name: "Atelier Offset",
    tags: { structure: ["Asymmetrical"], aesthetic: ["Minimal", "Modern"], subject: ["Fashion", "Portfolio"] },
    slideRange: [2, 10], photoMin: 2, themes: ["ivory", "paper", "charcoal"], mirror: true,
    pattern: { opener: [], body: ["o1", "o2"], closer: [] },
    units: {
      o1: { span: 1,
        slots: [
          { id: "t", role: "hero",   f: [0.10, 0.22, 0.46, 0.82], z: 10, pr: 0, o: "p" },
          { id: "s", role: "detail", f: [0.64, 0.10, 0.26, 0.21], z: 20, pr: 2, o: "s" },
        ],
        text: [capt("handle", 0.10, 0.075, "l"), capt("website", 0.90, 0.075, "r")] },
      o2: { span: 1,
        slots: [
          { id: "t", role: "hero",   f: [0.44, -0.04, 0.46, 0.82], z: 10, pr: 0, o: "p" },
          { id: "s", role: "detail", f: [0.10, 0.64, 0.26, 0.21], z: 20, pr: 2, o: "s" },
        ],
        text: [capt("handle", 0.10, 0.925, "l")] },
    } },

  { id: "twin", name: "Twin Spread",
    tags: { structure: ["Asymmetrical"], aesthetic: ["Editorial", "Magazine"], subject: ["Photography", "Travel"] },
    slideRange: [2, 10], photoMin: 3, themes: ["paper", "ivory", "sand"], mirror: true,
    pattern: { opener: [], body: ["s1", "s2"], closer: [] },
    units: {
      s1: { span: 2,
        slots: [
          { id: "a", role: "hero",    f: [-0.05, 0.10, 0.72, 0.70], z: 10, pr: 0, o: "p" },
          { id: "b", role: "support", f: [0.78, 0.24, 0.60, 0.44], z: 10, pr: 0, o: "l" },
          { id: "c", role: "hero",    f: [1.52, 0.08, 0.53, 0.62], z: 10, pr: 1, o: "p" },
        ],
        text: [capt("website", 0.07, 0.925, "l"), capt("handle", 1.93, 0.925, "r")] },
      s2: { span: 2,
        slots: [
          { id: "a", role: "hero",    f: [0.07, 0.16, 0.55, 0.62], z: 10, pr: 0, o: "p" },
          { id: "b", role: "hero",    f: [0.70, 0.06, 0.62, 0.42], z: 10, pr: 0, o: "l" },
          { id: "c", role: "support", f: [1.46, 0.56, 0.59, 0.38], z: 10, pr: 1, o: "l" },
          { id: "d", role: "detail",  f: [1.10, 0.58, 0.24, 0.22], z: 30, pr: 2, o: "s" },
        ],
        text: [capt("label", 0.07, 0.925, "l", { color: "ink", content: "FIELD NOTES" }),
               capt("handle", 1.93, 0.925, "r")] },
    } },

  { id: "index", name: "Mono Index",
    tags: { structure: [], aesthetic: ["Minimalist", "Minimal"], subject: ["Portfolio"] },
    slideRange: [2, 10], photoMin: 2, themes: ["ivory", "charcoal", "paper"], mirror: true,
    pattern: { opener: [], body: ["m1", "m2"], closer: [] },
    units: {
      m1: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.30, 0.27, 0.40, 0.40], z: 10, pr: 0, o: "a" }],
        text: [
          { role: "page", a: [0.07, 0.14], al: "l", size: 0.052, track: 0.02, weight: 600, font: "display", color: "ink", content: "0{page}" },
          capt("website", 0.5, 0.87, "c"),
        ],
        deco: [{ kind: "rule", from: [0.07, 0.175], to: [0.20, 0.175], w: 0.0012 }] },
      m2: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.44, 0.31, 0.44, 0.40], z: 10, pr: 0, o: "a" }],
        text: [
          { role: "page", a: [0.07, 0.14], al: "l", size: 0.052, track: 0.02, weight: 600, font: "display", color: "ink", content: "0{page}" },
          capt("handle", 0.07, 0.87, "l"),
        ] },
    } },

  { id: "echo", name: "Hero Echo",
    tags: { structure: ["Asymmetrical"], aesthetic: ["Modern", "Editorial"], subject: ["Photography", "Travel"] },
    slideRange: [3, 10], photoMin: 3, themes: ["paper", "ivory"], mirror: true,
    pattern: { opener: ["big"], body: ["pair", "pair2"], closer: ["end"] },
    units: {
      big: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0, 0, 1, 1], z: 5, pr: 0, o: "a" }],
        text: [capt("handle", 0.5, 0.905, "c", { color: "over" })] },
      pair: { span: 1,
        slots: [
          { id: "a", role: "hero",   f: [0.07, 0.10, 0.60, 0.56], z: 10, pr: 0, o: "a" },
          { id: "b", role: "detail", f: [0.55, 0.50, 0.38, 0.38], z: 20, pr: 1, o: "s" },
        ],
        text: [capt("website", 0.07, 0.925, "l")] },
      pair2: { span: 1,
        slots: [
          { id: "a", role: "hero",   f: [0.33, 0.10, 0.60, 0.56], z: 10, pr: 0, o: "a" },
          { id: "b", role: "detail", f: [0.07, 0.50, 0.38, 0.38], z: 20, pr: 1, o: "s" },
        ],
        text: [capt("handle", 0.93, 0.925, "r")] },
      end: { span: 1,
        slots: [{ id: "p", role: "hero", f: [0.26, 0.20, 0.48, 0.48], z: 10, pr: 0, o: "a" }],
        text: [capt("website", 0.5, 0.80, "c")] },
    } },
];

export const STYLE_TAGS = [
  "Minimal", "Editorial", "Fashion", "Travel", "Luxury", "Portfolio",
  "Photography", "Magazine", "Modern", "Minimalist", "Grid", "Collage", "Asymmetrical",
];

export function templateHasTag(t, tag) {
  return t.tags.structure.includes(tag) || t.tags.aesthetic.includes(tag) || t.tags.subject.includes(tag);
}

export function getTemplate(id) {
  return TEMPLATES.find(t => t.id === id) || null;
}
